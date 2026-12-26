/* Nocturne — rendering engine: scene mounting, WebGL post-processing pipeline, CRT/optics overlay */
(function (global) {
  'use strict';
  var FX = global.NocturneFX;

  /* ------------------------------------------------------------------ */
  /* GLSL sources                                                        */
  /* ------------------------------------------------------------------ */
  var VERT_QUAD = [
    'attribute vec2 aPos;', 'varying vec2 vUv;',
    'void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }'
  ].join('\n');

  var BRIGHT_FS = [
    'precision highp float;',
    'varying vec2 vUv; uniform sampler2D uSrc; uniform vec2 uSrcRes;',
    'uniform float uCurvature; uniform float uPixel; uniform float uThreshold;',
    'vec2 warpUv(vec2 uv){ vec2 c = uv * 2.0 - 1.0; float r2 = dot(c, c); c *= 1.0 - uCurvature * 0.26 * r2 * (0.55 + 0.45 * r2); return c * 0.5 + 0.5; }',
    'vec2 snap(vec2 uv){ if (uPixel > 1.5) { vec2 px = floor(uv * uSrcRes / uPixel) + 0.5; return px * uPixel / uSrcRes; } return uv; }',
    'void main(){',
    '  vec2 uv = snap(warpUv(vUv));',
    '  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { gl_FragColor = vec4(0.0); return; }',
    '  vec4 c = texture2D(uSrc, uv);',
    '  float br = max(c.r, max(c.g, c.b)) * c.a;',
    '  float w = smoothstep(uThreshold, uThreshold + 0.32, br);',
    '  gl_FragColor = vec4(c.rgb * c.a * w, 1.0);',
    '}'
  ].join('\n');

  var BLUR_FS = [
    'precision highp float;',
    'varying vec2 vUv; uniform sampler2D uTex; uniform vec2 uDir;',
    'void main(){',
    '  vec3 c = texture2D(uTex, vUv).rgb * 0.227027;',
    '  c += texture2D(uTex, vUv + uDir * 1.384615).rgb * 0.316216;',
    '  c += texture2D(uTex, vUv - uDir * 1.384615).rgb * 0.316216;',
    '  c += texture2D(uTex, vUv + uDir * 3.230769).rgb * 0.070270;',
    '  c += texture2D(uTex, vUv - uDir * 3.230769).rgb * 0.070270;',
    '  gl_FragColor = vec4(c, 1.0);',
    '}'
  ].join('\n');

  var FINAL_FS = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uSrc; uniform sampler2D uBloom; uniform sampler2D uHistory;',
    'uniform vec2 uSrcRes;',
    'uniform float uEnabled;',
    'uniform float uBloomOn; uniform float uBloomStrength;',
    'uniform float uChromatic; uniform float uSharpen;',
    'uniform float uCurvature; uniform float uPixel;',
    'uniform float uExposure; uniform float uContrast; uniform float uSaturation; uniform float uTemperature; uniform float uHue;',
    'uniform float uTrailsOn; uniform float uTrailDecay;',
    'uniform float uGrain; uniform float uGrainSeed; uniform float uNb;',
    'float grainAt(vec3 c){',
    '  // film grain lives on the picture, never on true black: the gate is zero where the pixel is black,',
    '  // so empty areas stay exactly #000000 (OLED pixels off) instead of a faint flickering grey veil',
    '  float gate = smoothstep(0.0, 0.06, max(c.r, max(c.g, c.b)));',
    '  float r = fract(sin(dot(gl_FragCoord.xy + vec2(uGrainSeed * 17.13, uGrainSeed * 31.71), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;',
    '  return r * uGrain * gate;',
    '}',
    '',
    'vec2 warpUv(vec2 uv){ vec2 c = uv * 2.0 - 1.0; float r2 = dot(c, c); c *= 1.0 - uCurvature * 0.26 * r2 * (0.55 + 0.45 * r2); return c * 0.5 + 0.5; }',
    'vec2 snap(vec2 uv){ if (uPixel > 1.5) { vec2 px = floor(uv * uSrcRes / uPixel) + 0.5; return px * uPixel / uSrcRes; } return uv; }',
    'vec4 srcRaw(vec2 uv){ if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0); return texture2D(uSrc, uv); }',
    'vec3 hueShift(vec3 c, float a){',
    '  if (abs(a) < 0.0005) return c;',
    '  const vec3 k = vec3(0.57735027);',
    '  float ca = cos(a), sa = sin(a);',
    '  return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);',
    '}',
    '',
    'void main(){',
    '  vec2 wuv = warpUv(vUv);',
    '  vec2 cu = vUv * 2.0 - 1.0; float cr2 = dot(cu, cu);',
    '  float caAmt = uChromatic * 0.009 * (0.25 + cr2);',
    '  vec4 cCen = srcRaw(snap(wuv));',
    '  vec4 cR = srcRaw(snap(wuv + cu * caAmt));',
    '  vec4 cB = srcRaw(snap(wuv - cu * caAmt));',
    '  vec3 col = cCen.rgb;',
    '  if (uEnabled > 0.5) {',
    '    col.r = cR.r;',
    '    col.b = cB.b;',
    '  }',
    '  float alpha = cCen.a;',
    '  if (uEnabled > 0.5 && uSharpen > 0.001) {',
    '    vec2 tx = 1.0 / uSrcRes;',
    '    vec3 n1 = srcRaw(snap(wuv + vec2(tx.x, 0.0))).rgb;',
    '    vec3 n2 = srcRaw(snap(wuv - vec2(tx.x, 0.0))).rgb;',
    '    vec3 n3 = srcRaw(snap(wuv + vec2(0.0, tx.y))).rgb;',
    '    vec3 n4 = srcRaw(snap(wuv - vec2(0.0, tx.y))).rgb;',
    '    vec3 avg = (n1 + n2 + n3 + n4) * 0.25;',
    '    col += (col - avg) * uSharpen * 0.85 * step(0.25, alpha);',
    '  }',
    '  if (uEnabled > 0.5) {',
    '    col *= uExposure;',
    '    col = hueShift(col, radians(uHue));',
    '    col = (col - 0.5) * uContrast + 0.5;',
    '    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));',
    '    col = mix(vec3(luma), col, uSaturation);',
    '    col.r += uTemperature * 0.13;',
    '    col.b -= uTemperature * 0.13;',
    '    col.g += uTemperature * 0.02;',
    '    col = max(col, vec3(0.0));',
    '  }',
    '  vec3 bloom = vec3(0.0);',
    '  if (uEnabled > 0.5 && uBloomOn > 0.5) {',
    '    bloom = texture2D(uBloom, vUv).rgb * uBloomStrength;',
    '  }',
    '  vec4 cur = vec4(col * alpha + bloom, alpha);',
    '  if (uEnabled > 0.5 && uTrailsOn > 0.5) {',
    '    vec4 h = texture2D(uHistory, vUv);',
    '    cur.rgb = max(cur.rgb, h.rgb * uTrailDecay);',
    '    cur.a = max(cur.a, h.a * uTrailDecay);',
    '  }',
    '  // Non-black brightness (app-wide picture tuning): scales colour and mid-tones only; 0 stays exactly 0.',
    '  cur.rgb = min(cur.rgb * uNb, vec3(1.0));',
    '  // with trails on, grain is added by the present pass instead (so it never feeds the feedback buffer)',
    '  if (uEnabled > 0.5 && uTrailsOn < 0.5 && abs(uGrain) > 0.00001) {',
    '    cur.rgb = max(cur.rgb + vec3(grainAt(cur.rgb)), vec3(0.0));',
    '  }',
    '  gl_FragColor = cur;',
    '}'
  ].join('\n');

  var PRESENT_FS = [
    'precision highp float;',
    'varying vec2 vUv; uniform sampler2D uTex; uniform float uGrain; uniform float uGrainSeed;',
    'float grainAt(vec3 c){',
    '  float gate = smoothstep(0.0, 0.06, max(c.r, max(c.g, c.b)));',
    '  float r = fract(sin(dot(gl_FragCoord.xy + vec2(uGrainSeed * 17.13, uGrainSeed * 31.71), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;',
    '  return r * uGrain * gate;',
    '}',
    'void main(){ vec4 c = texture2D(uTex, vUv); if (abs(uGrain) > 0.00001) { c.rgb = max(c.rgb + vec3(grainAt(c.rgb)), vec3(0.0)); } gl_FragColor = c; }'
  ].join('\n');

  /* ------------------------------------------------------------------ */
  /* Small WebGL helpers                                                  */
  /* ------------------------------------------------------------------ */
  function compileProgram(gl, vertSrc, fragSrc, label) {
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        var log = gl.getShaderInfoLog(s);
        gl.deleteShader(s);
        throw new Error(label + ' shader compile failed: ' + log);
      }
      return s;
    }
    var vs = sh(gl.VERTEX_SHADER, vertSrc), fs = sh(gl.FRAGMENT_SHADER, fragSrc);
    var prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(label + ' program link failed: ' + gl.getProgramInfoLog(prog));
    }
    return prog;
  }

  function createTexture(gl) {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  function createTarget(gl, w, h) {
    var tex = createTexture(gl);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    var fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return { fbo: fbo, tex: tex, w: w, h: h };
  }

  function deleteTarget(gl, t) {
    if (!t) return;
    gl.deleteFramebuffer(t.fbo); gl.deleteTexture(t.tex);
  }

  /* ------------------------------------------------------------------ */
  /* PostPipeline — shader post-processing for every scene               */
  /* ------------------------------------------------------------------ */
  function PostPipeline(canvas, gl) {
    this.canvas = canvas; this.gl = gl;
    this.outW = 0; this.outH = 0;
    this.ok = false;
    this.targets = [];
    try {
      this.progBright = compileProgram(gl, VERT_QUAD, BRIGHT_FS, 'Bright');
      this.progBlur = compileProgram(gl, VERT_QUAD, BLUR_FS, 'Blur');
      this.progFinal = compileProgram(gl, VERT_QUAD, FINAL_FS, 'Final');
      this.progPresent = compileProgram(gl, VERT_QUAD, PRESENT_FS, 'Present');
      this.buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      // cache locations
      this.loc = {};
      ['progBright', 'progBlur', 'progFinal', 'progPresent'].forEach(function (pk) {
        var p = this[pk], loc = {};
        var n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (var i = 0; i < n; i++) {
          var info = gl.getActiveUniform(p, i);
          loc[info.name] = gl.getUniformLocation(p, info.name);
        }
        var al = gl.getAttribLocation(p, 'aPos');
        this.loc[pk] = { u: loc, a: al };
      }, this);
      this.srcTex = createTexture(gl);
      this.blackTex = createTexture(gl);
      gl.bindTexture(gl.TEXTURE_2D, this.blackTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      this.bloomA = null; this.bloomB = null; this.histA = null; this.histB = null;
      this.histRead = null; this.histWrite = null;
      this.trailsWasOn = false;
      this.blackTexReady = true;
      this.ok = true;
    } catch (e) {
      this.ok = false;
      this.error = e;
      if (global.console) console.error(e);
    }
  }
  PostPipeline.prototype.disposeTargets = function () {
    var gl = this.gl;
    if (this.bloomA) deleteTarget(gl, this.bloomA);
    if (this.bloomB) deleteTarget(gl, this.bloomB);
    if (this.histA) deleteTarget(gl, this.histA);
    if (this.histB) deleteTarget(gl, this.histB);
    this.bloomA = this.bloomB = this.histA = this.histB = null;
    this.histRead = this.histWrite = null;
  };
  PostPipeline.prototype.resize = function (w, h, detail, canvasW, canvasH) {
    if (!this.ok) return;
    if (w < 2 || h < 2) return;
    this.outW = w; this.outH = h; this.detail = detail;
    var gl = this.gl;
    this.disposeTargets();
    var bScale = [0.25, 0.33, 0.42, 0.5][Math.max(0, Math.min(3, detail))];
    var bw = Math.max(2, Math.round(w * bScale)), bh = Math.max(2, Math.round(h * bScale));
    this.bloomA = createTarget(gl, bw, bh);
    this.bloomB = createTarget(gl, bw, bh);
    this.histA = createTarget(gl, w, h);
    this.histB = createTarget(gl, w, h);
    this.histRead = this.histA; this.histWrite = this.histB;
    this.bloomW = bw; this.bloomH = bh;
    this.trailsWasOn = false;
    this.gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  PostPipeline.prototype._bindQuad = function (progKey) {
    var gl = this.gl, info = this.loc[progKey];
    gl.useProgram(this[progKey]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.enableVertexAttribArray(info.a);
    gl.vertexAttribPointer(info.a, 2, gl.FLOAT, false, 0, 0);
    return info.u;
  };
  PostPipeline.prototype._clearTarget = function (t) {
    var gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, t.w, t.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };
  PostPipeline.prototype.render = function (sourceCanvas, sourceType, post, dt, detail, t) {
    var gl = this.gl;
    if (!this.ok || !this.outW) return;
    var w = this.outW, h = this.outH;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    var enabled = post.enabled !== false;
    var bloomOn = enabled && post.bloom > 0.004;
    var trailsOn = enabled && post.trails > 0.004;
    var curvature = enabled ? post.curvature : 0;
    var pixel = enabled ? post.pixelate : 1;
    // film grain (display space, same visual weight the 2D overlay used to paint): changes at 24 fps, is
    // luminance-gated in the shader so pure black pixels receive none of it
    var grainAmt = enabled ? post.grain * 0.24 : 0;
    var grainSeed = ((Math.floor((t || 0) * 24) % 997) + 997) % 997;

    // ---------- upload source frame ----------
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, sourceType === '2d');
    // Canvas 2D backing stores are already premultiplied; enabling this flag would premultiply twice
    // and crush semi-transparent gradients. Keep raw premultiplied data and un-premultiply in GLSL.
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);

    // ---------- bloom ----------
    if (bloomOn) {
      // bright pass -> bloomA
      var ub = this._bindQuad('progBright');
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomA.fbo);
      gl.viewport(0, 0, this.bloomW, this.bloomH);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.uniform1i(ub.uSrc, 0);
      gl.uniform2f(ub.uSrcRes, sourceCanvas.width, sourceCanvas.height);
      gl.uniform1f(ub.uCurvature, curvature);
      gl.uniform1f(ub.uPixel, pixel);
      gl.uniform1f(ub.uThreshold, 0.56);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // One separable Gaussian pair at half-ish resolution keeps bloom silky on integrated GPUs.
      // Higher profiles simply widen the kernel; no extra full-frame passes are added.
      var ul = this._bindQuad('progBlur');
      gl.uniform1i(ul.uTex, 0);
      var spread = (detail >= 2 ? 1.85 : 1.3) * (detail >= 3 ? 1.12 : 1.0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomB.fbo);
      gl.viewport(0, 0, this.bloomW, this.bloomH);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.bloomA.tex);
      gl.uniform2f(ul.uDir, spread / this.bloomW, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomA.fbo);
      gl.viewport(0, 0, this.bloomW, this.bloomH);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.bloomB.tex);
      gl.uniform2f(ul.uDir, 0, spread / this.bloomH);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // ---------- history setup for trails ----------
    if (trailsOn && !this.trailsWasOn) {
      this._clearTarget(this.histA);
      this._clearTarget(this.histB);
      this.histRead = this.histA; this.histWrite = this.histB;
    }
    this.trailsWasOn = trailsOn;

    // ---------- final pass ----------
    var uf = this._bindQuad('progFinal');
    var finalTarget = trailsOn ? this.histWrite.fbo : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, finalTarget);
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(uf.uSrc, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, bloomOn ? this.bloomA.tex : this.blackTex);
    gl.uniform1i(uf.uBloom, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.histRead.tex);
    gl.uniform1i(uf.uHistory, 2);
    gl.uniform2f(uf.uSrcRes, sourceCanvas.width, sourceCanvas.height);
    gl.uniform1f(uf.uEnabled, enabled ? 1 : 0);
    gl.uniform1f(uf.uBloomOn, bloomOn ? 1 : 0);
    gl.uniform1f(uf.uBloomStrength, enabled ? post.bloom * 0.92 : 0);
    gl.uniform1f(uf.uChromatic, enabled ? post.chromatic : 0);
    gl.uniform1f(uf.uSharpen, enabled ? post.sharpen : 0);
    gl.uniform1f(uf.uCurvature, curvature);
    gl.uniform1f(uf.uPixel, pixel);
    gl.uniform1f(uf.uExposure, enabled ? post.exposure : 1);
    gl.uniform1f(uf.uContrast, enabled ? post.contrast : 1);
    gl.uniform1f(uf.uSaturation, enabled ? post.saturation : 1);
    gl.uniform1f(uf.uTemperature, enabled ? post.temperature : 0);
    gl.uniform1f(uf.uHue, enabled ? post.hue : 0);
    gl.uniform1f(uf.uTrailsOn, trailsOn ? 1 : 0);
    gl.uniform1f(uf.uGrain, trailsOn ? 0 : grainAmt);
    gl.uniform1f(uf.uGrainSeed, grainSeed);
    gl.uniform1f(uf.uNb, (FX.tuning && FX.tuning.nonBlack) || 1);
    var decay = Math.pow(1 - (0.03 + post.trails * 0.17), Math.min(0.1, dt) * 60);
    gl.uniform1f(uf.uTrailDecay, decay);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // ---------- present ----------
    if (trailsOn) {
      var up = this._bindQuad('progPresent');
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.histWrite.tex);
      gl.uniform1i(up.uTex, 0);
      gl.uniform1f(up.uGrain, grainAmt);
      gl.uniform1f(up.uGrainSeed, grainSeed);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      var tmp = this.histRead; this.histRead = this.histWrite; this.histWrite = tmp;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };

  /* ------------------------------------------------------------------ */
  /* Overlay 2D — film grain, CRT masks, volumetric rays, flare, etc.    */
  /* ------------------------------------------------------------------ */
  function Overlay(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.grainTiles = [];
    this.maskPatterns = {};
    this.makeGrain();
    this.cssW = 0; this.cssH = 0; this.pxScale = 1;
  }
  Overlay.prototype.makeGrain = function () {
    var rnd = U.mulberry32(31337);
    for (var n = 0; n < 3; n++) {
      var c = document.createElement('canvas'); c.width = c.height = 192;
      var g = c.getContext('2d'); var img = g.createImageData(192, 192); var d = img.data;
      for (var i = 0; i < d.length; i += 4) {
        var v = 128 + (rnd() - 0.5) * 210;
        d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      this.grainTiles.push(c);
    }
  };
  Overlay.prototype.makeMaskPatterns = function () {
    var ctx = this.ctx;
    function tile(w, h, draw) {
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      var g = c.getContext('2d'); draw(g, w, h);
      return ctx.createPattern(c, 'repeat');
    }
    // scanlines: 4 CSS px period, dark line + faint bright gap highlight
    this.maskPatterns.scanlines = tile(4, 4, function (g) {
      g.fillStyle = 'rgba(0,0,0,1)'; g.fillRect(0, 0, 4, 1.35);
      g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(0, 2.1, 4, 0.5);
    });
    // aperture grille: RGB phosphor stripes separated by black
    this.maskPatterns.grille = tile(6, 4, function (g) {
      g.fillStyle = 'rgba(255,70,70,0.34)'; g.fillRect(0, 0, 1.3, 4);
      g.fillStyle = 'rgba(70,255,120,0.34)'; g.fillRect(2, 0, 1.3, 4);
      g.fillStyle = 'rgba(70,130,255,0.34)'; g.fillRect(4, 0, 1.3, 4);
      g.fillStyle = 'rgba(0,0,0,0.95)'; g.fillRect(1.3, 0, 0.7, 4); g.fillRect(3.3, 0, 0.7, 4); g.fillRect(5.3, 0, 0.7, 4);
    });
    // dot mask
    this.maskPatterns.dot = tile(4, 4, function (g) {
      g.fillStyle = 'rgba(0,0,0,0.92)';
      [[0, 0], [4, 0], [0, 4], [4, 4], [2, 2]].forEach(function (p) { g.beginPath(); g.arc(p[0], p[1], 0.95, 0, Math.PI * 2); g.fill(); });
    });
  };
  Overlay.prototype.resize = function (cssW, cssH, pxScale) {
    this.cssW = cssW; this.cssH = cssH; this.pxScale = pxScale;
    if (!this.maskPatterns.scanlines) this.makeMaskPatterns();
  };
  Overlay.prototype.draw = function (post, paletteObj, t, detail, quality, opts) {
    var ctx = this.ctx, w = this.cssW, h = this.cssH;
    if (!ctx || !w || !h) return;
    var grainInShader = !!(opts && opts.grainInShader);
    // transform set every frame (canvas resize resets it)
    ctx.setTransform(this.pxScale, 0, 0, this.pxScale, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, w, h);
    if (!post || post.enabled === false) return;
    var cols = paletteObj ? paletteObj.colors : ['#FFB454', '#8C7BFF', '#66E3D0', '#ffffff'];
    var U = FX.util, hexToRgb = U.hexToRgb, rgba = U.rgba;

    // ---------- volumetric light shafts ----------
    if (post.rays > 0.002) {
      this.drawRays(ctx, w, h, post, cols, t, detail);
    }
    // ---------- lens flare ----------
    if (post.flare > 0.002) {
      this.drawFlare(ctx, w, h, post, cols, t, detail);
    }
    // ---------- CRT mask ----------
    if (post.maskStyle !== 'off' && post.maskIntensity > 0.002) {
      var pat = this.maskPatterns[post.maskStyle];
      if (pat) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, post.maskIntensity * (post.maskStyle === 'scanlines' ? 0.62 : 0.68));
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    }
    // ---------- film grain ----------
    // (drawn here only when the WebGL post pipeline is unavailable; otherwise the final shader adds it,
    // gated by scene luminance so it never lifts pure black to grey)
    if (post.grain > 0.002 && !grainInShader) {
      var frame = Math.floor(t * 24);
      var tileIdx = frame % this.grainTiles.length;
      var tile = this.grainTiles[tileIdx];
      var ox = Math.floor(U.hash2(frame, 1.7) * 192), oy = Math.floor(U.hash2(frame, 4.2) * 192);
      var pat2 = ctx.createPattern(tile, 'repeat');
      ctx.save();
      ctx.globalAlpha = Math.min(0.5, post.grain * 0.26);
      ctx.translate(-ox, -oy);
      ctx.fillStyle = pat2;
      ctx.fillRect(ox, oy, w + 4, h + 4);
      ctx.restore();
    }
    // ---------- flicker ----------
    if (post.flicker > 0.002) {
      var fnoise = U.hash2(Math.floor(t * 60), 9.3);
      var fa = (0.015 + 0.055 * fnoise) * post.flicker;
      ctx.fillStyle = 'rgba(0,0,0,' + fa.toFixed(3) + ')';
      ctx.fillRect(0, 0, w, h);
      if (fnoise > 0.86) {
        ctx.fillStyle = 'rgba(255,255,255,' + (0.012 * post.flicker).toFixed(3) + ')';
        ctx.fillRect(0, 0, w, h);
      }
    }
    // ---------- CRT roll bar ----------
    if (post.rollBar > 0.002) {
      var barH = h * 0.12;
      var yy = ((t * 0.075) % 1) * (h + barH * 2) - barH;
      // wrap for seamless repeat
      for (var rep = 0; rep < 2; rep++) {
        var y0 = yy + rep * (h + barH * 2);
        if (y0 > h + barH || y0 < -barH * 2) continue;
        var g = ctx.createLinearGradient(0, y0, 0, y0 + barH);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(0.42, 'rgba(255,255,255,' + (0.055 * post.rollBar).toFixed(4) + ')');
        g.addColorStop(0.55, 'rgba(255,255,255,' + (0.075 * post.rollBar).toFixed(4) + ')');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g; ctx.fillRect(0, y0, w, barH);
      }
    }
  };
  var U = FX.util;
  Overlay.prototype.drawRays = function (ctx, w, h, post, cols, t, detail) {
    var U = FX.util, rgba = U.rgba;
    var amount = post.rays;
    var n = [4, 6, 8, 11][Math.max(0, Math.min(3, detail))];
    var ox = w * 0.86, oy = -h * 0.08;
    var centerAng = Math.PI * 0.70, spread = 1.42;
    var maxLen = Math.sqrt(w * w + h * h) * 1.28;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (var i = 0; i < n; i++) {
      var f = n === 1 ? 0.5 : i / (n - 1);
      var ang = centerAng + (f - 0.5) * spread + Math.sin(t * 0.09 + i * 1.73) * 0.045 + Math.sin(t * 0.21 + i * 0.6) * 0.015;
      var wa = 0.012 + 0.05 * U.hash2(i, 3.3) + 0.018 * (0.5 + 0.5 * Math.sin(t * 0.16 + i * 2.1));
      var len = maxLen * (0.72 + 0.35 * U.hash2(i, 8.1));
      var sway = Math.sin(t * 0.13 + i) * 0.05;
      var a1 = ang - wa + sway, a2 = ang + wa + sway * 0.6;
      var ex = ox + Math.cos(ang) * len, ey = oy + Math.sin(ang) * len;
      var x1 = ox + Math.cos(a1) * len, y1 = oy + Math.sin(a1) * len;
      var x2 = ox + Math.cos(a2) * len, y2 = oy + Math.sin(a2) * len;
      var g = ctx.createLinearGradient(ox, oy, ex, ey);
      var pulse = 0.72 + 0.28 * Math.sin(t * 0.27 + i * 1.9);
      var cA = cols[1 + (i % 2)], cB = cols[(i + 2) % 4];
      g.addColorStop(0, rgba(cA, 0.26 * amount * pulse));
      g.addColorStop(0.14, rgba(cB, 0.17 * amount * pulse));
      g.addColorStop(0.45, rgba(cA, 0.075 * amount * pulse));
      g.addColorStop(1, rgba(cA, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(x1, y1); ctx.lineTo(x2, y2); ctx.closePath(); ctx.fill();
    }
    // light source bloom
    var glowR = Math.max(w, h) * 0.55;
    var sg = ctx.createRadialGradient(ox, oy, 0, ox, oy, glowR);
    sg.addColorStop(0, rgba(cols[1], 0.22 * amount));
    sg.addColorStop(0.25, rgba(cols[2], 0.09 * amount));
    sg.addColorStop(1, rgba(cols[2], 0));
    ctx.fillStyle = sg; ctx.fillRect(ox - glowR, oy - glowR, glowR * 2, glowR * 2);
    // floating dust motes catching the light
    var nd = Math.round(26 * (0.6 + detail * 0.18));
    for (var d = 0; d < nd; d++) {
      var base = U.hash2(d, 2.7);
      var mx = w * (0.1 + 0.82 * U.hash2(d, 5.1)) + Math.sin(t * 0.12 + d) * w * 0.018;
      var my = (U.hash2(d, 9.4) * h - t * (0.008 + 0.01 * U.hash2(d, 3.2)) % h + h) % h;
      var tw = 0.5 + 0.5 * Math.sin(t * (0.5 + base) + d * 2.2);
      var mr = (1.0 + 2.2 * U.hash2(d, 6.6)) * (h / 1080);
      var ma = (0.12 + 0.5 * tw) * amount;
      ctx.fillStyle = rgba(cols[(d + 1) % 4], ma * 0.22); ctx.beginPath(); ctx.arc(mx, my, mr * 4.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgba('#ffffff', ma * 0.6); ctx.beginPath(); ctx.arc(mx, my, mr * 0.75, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  };
  /* Photographic lens flare: a small hot core, one long hair-thin anamorphic streak with a soft
     chromatic skirt, a faint vertical cross, a thin colour-split halo ring and a few restrained
     aperture ghosts with a brighter rim. Everything is additive and low in alpha so it reads as
     light passing through glass, never as a painted sticker. */
  Overlay.prototype.drawFlare = function (ctx, w, h, post, cols, t, detail) {
    var rgba = FX.util.rgba;
    var amount = post.flare;
    var ox = w * 0.76, oy = h * 0.15;
    var cx = w * 0.5, cy = h * 0.5;
    var unit = Math.max(0.6, h / 1080);
    var pulse = 0.93 + 0.05 * Math.sin(t * 0.27) + 0.02 * Math.sin(t * 0.63 + 1.1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // elliptical burst: a radial gradient scaled into a long thin ellipse gives a smooth
    // at-any-size falloff with a white-hot centre and soft coloured tails
    var burst = function (len, half, alpha, cCore, cMid, cTail, ang) {
      ctx.save();
      ctx.translate(ox, oy);
      if (ang) ctx.rotate(ang);
      ctx.scale(1, half / len);
      var g = ctx.createRadialGradient(0, 0, 0, 0, 0, len);
      g.addColorStop(0, rgba(cCore, alpha));
      g.addColorStop(0.045, rgba(cMid, alpha * 0.9));
      g.addColorStop(0.16, rgba(cMid, alpha * 0.42));
      g.addColorStop(0.42, rgba(cTail, alpha * 0.13));
      g.addColorStop(0.74, rgba(cTail, alpha * 0.032));
      g.addColorStop(1, rgba(cTail, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, len, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };
    var L = w * 0.46 * pulse;
    // anamorphic streak: wide blue skirt, warm body, hair-thin white core
    burst(L * 1.02, 15 * unit, 0.075 * amount, cols[2], cols[2], cols[1], 0);
    burst(L * 0.88, 5.2 * unit, 0.19 * amount, cols[1], cols[1], cols[2], 0);
    burst(L * 0.72, 2.0 * unit, 0.52 * amount, '#ffffff', '#fff7ea', cols[1], 0);
    // faint vertical cross streak
    burst(h * 0.105, 1.5 * unit, 0.22 * amount, '#ffffff', cols[1], cols[2], Math.PI / 2);

    // core: tiny white-hot centre, tight halo, barely-there veil
    var core = function (rad, a0, a1, c0, c1) {
      var g = ctx.createRadialGradient(ox, oy, 0, ox, oy, rad);
      g.addColorStop(0, rgba(c0, a0)); g.addColorStop(0.22, rgba(c1, a1)); g.addColorStop(0.55, rgba(c1, a1 * 0.28)); g.addColorStop(1, rgba(c1, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ox, oy, rad, 0, Math.PI * 2); ctx.fill();
    };
    core(h * 0.15, 0.028 * amount * pulse, 0.011 * amount, cols[0], cols[0]);
    core(h * 0.042, 0.58 * amount * pulse, 0.10 * amount, '#ffffff', cols[0]);
    core(h * 0.013, 0.95 * amount * pulse, 0.25 * amount, '#ffffff', '#ffffff');

    // thin chromatic halo ring: warm upper arc fading into a cool lower arc
    var hr = h * 0.088, lw = Math.max(1, 1.5 * unit);
    var ringSeg = function (rad, a0, a1, col, peak) {
      var n = 36;
      ctx.lineCap = 'butt';
      ctx.lineWidth = lw;
      for (var i = 0; i < n; i++) {
        var f0 = i / n, f1 = (i + 1) / n;
        var k = Math.sin(Math.PI * (f0 + f1) * 0.5); k *= k;
        ctx.strokeStyle = rgba(col, peak * k);
        ctx.beginPath(); ctx.arc(ox, oy, rad, a0 + (a1 - a0) * f0, a0 + (a1 - a0) * f1 + 0.004); ctx.stroke();
      }
    };
    ringSeg(hr, Math.PI * 0.86, Math.PI * 1.36, cols[1], 0.11 * amount);
    ringSeg(hr + lw * 0.6, Math.PI * 1.62, Math.PI * 2.12, cols[2], 0.085 * amount);
    ringSeg(hr - lw * 0.5, Math.PI * 1.24, Math.PI * 1.74, cols[0], 0.05 * amount);

    // aperture ghosts along the optical axis (mirrored through frame centre)
    // [k, radius (x h), colour index, alpha, sides (0 = circle, 6 = hexagon)]
    var ghosts = [
      [0.34, 0.034, 1, 0.045, 6], [0.58, 0.015, 2, 0.085, 0], [0.63, 0.058, 0, 0.024, 6],
      [0.92, 0.026, 3, 0.042, 0], [1.18, 0.046, 1, 0.028, 6], [1.46, 0.018, 2, 0.060, 0],
      [1.84, 0.030, 0, 0.032, 6], [2.12, 0.080, 3, 0.016, 0]
    ];
    var dx = cx - ox, dy = cy - oy;
    var pathShape = function (x, y, r, sides) {
      ctx.beginPath();
      if (sides) {
        for (var s = 0; s < sides; s++) {
          var a = s / sides * Math.PI * 2 + 0.42;
          if (s) ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
          else ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        }
        ctx.closePath();
      } else ctx.arc(x, y, r, 0, Math.PI * 2);
    };
    for (var i = 0; i < ghosts.length; i++) {
      var g = ghosts[i];
      var gx = ox + dx * g[0] + Math.sin(t * 0.17 + i * 1.7) * w * 0.005;
      var gy = oy + dy * g[0] + Math.cos(t * 0.14 + i * 1.3) * h * 0.005;
      var gr = g[1] * h;
      var col = cols[g[2] % 4];
      var ga = g[3] * amount * pulse;
      var rg = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      rg.addColorStop(0, rgba(col, ga * 0.5));
      rg.addColorStop(0.72, rgba(col, ga * 0.62));
      rg.addColorStop(0.9, rgba(col, ga * 1.0));   // bokeh discs are brighter at the rim
      rg.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = rg;
      pathShape(gx, gy, gr, g[4]);
      ctx.fill();
      if (g[4]) {
        // faint chromatic fringe on the hexagons, only on the side facing the flare
        var fa = Math.atan2(oy - gy, ox - gx);
        ctx.strokeStyle = rgba(cols[(g[2] + 1) % 4], ga * 0.58);
        ctx.lineWidth = Math.max(1, 1.1 * unit);
        ctx.beginPath(); ctx.arc(gx, gy, gr * 0.86, fa - 0.85, fa + 0.85); ctx.stroke();
      }
    }
    ctx.restore();
  };

  /* ------------------------------------------------------------------ */
  /* Renderer — mounts scenes into an offscreen source + post pipeline    */
  /* ------------------------------------------------------------------ */
  function Renderer(opts) {
    this.container = opts.container;
    this.displayCanvas = opts.displayCanvas;
    this.overlayCanvas = opts.overlayCanvas;
    this.settings = null; this.def = null; this.scene = null; this.palette = null; this.quality = null;
    this.sourceCanvas = null; this.sourceCtx = null; this.sourceGL = null; this.sourceType = '2d';
    this.postPipeline = null;
    this.fallback2d = null;
    this.direct = false; this.directCanvas = null; this.directGL = null; this.directOk = false;
    this.cssW = 1; this.cssH = 1; this.outPx = 1; this.ovPx = 1;
    this._glTried = false; this._renderError = null;
    this._onContextLost = opts.onContextLost || null;
    this._ctxLost = false; this._sceneCtxToken = 0;
    this.overlay = new Overlay(this.overlayCanvas);
    this.lastInfo = { width: 0, height: 0, engine: '2d', sourceW: 0, sourceH: 0 };
  }
  /* A lost WebGL context leaves a dead canvas behind (blank preview / black or white saver) that never
     comes back by itself. Report it through onContextLost; a token invalidates handlers of scenes
     that were already disposed (their deliberate loseContext() calls must not count as a failure). */
  Renderer.prototype._watchContext = function (canvas, where, token) {
    var self = this;
    if (!canvas || !canvas.addEventListener) return;
    canvas.addEventListener('webglcontextlost', function (ev) {
      try { ev.preventDefault(); } catch (e) { }
      if (token !== undefined && token !== self._sceneCtxToken) return;
      if (self._ctxLost) return;
      self._ctxLost = true;
      if (self._onContextLost) { try { self._onContextLost(where); } catch (e2) { } }
    }, false);
    canvas.addEventListener('webglcontextrestored', function () { self._ctxLost = false; }, false);
  };
  Renderer.prototype._initDisplayGL = function () {
    if (this._glTried) return;
    this._glTried = true;
    try {
      var gl = this.displayCanvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
      if (gl) {
        this.displayGL = gl;
        this._watchContext(this.displayCanvas, 'post pipeline');
        this.postPipeline = new PostPipeline(this.displayCanvas, gl);
        if (!this.postPipeline.ok) { this.postPipeline = null; this.displayGL = null; }
      }
    } catch (e) { this.postPipeline = null; this.displayGL = null; }
    if (!this.displayGL) {
      try { this.fallback2d = this.displayCanvas.getContext('2d'); } catch (e2) { this.fallback2d = null; }
    }
  };
  Renderer.prototype._measure = function () {
    var c = this.container;
    this.cssW = Math.max(2, Math.round(c.clientWidth || c.offsetWidth || 1280));
    this.cssH = Math.max(2, Math.round(c.clientHeight || c.offsetHeight || 720));
  };
  Renderer.prototype._sizeSource = function () {
    var q = this.quality, dpr = global.devicePixelRatio || 1;
    var cssW = this.cssW, cssH = this.cssH;
    if (this.def.engine === 'webgl') {
      var px = Math.min(dpr, q.dprCap) * q.glScale;
      var maxPix = 3.6e6, pix = cssW * px * cssH * px;
      if (pix > maxPix) px *= Math.sqrt(maxPix / pix);
      var sw = Math.max(2, Math.round(cssW * px)), sh = Math.max(2, Math.round(cssH * px));
      this.sourceCanvas.width = sw; this.sourceCanvas.height = sh;
      this._srcPxX = sw / cssW; this._srcPxY = sh / cssH;
      if (this.sourceGL) this.sourceGL.viewport(0, 0, sw, sh);
    } else {
      var px2 = Math.min(dpr, q.dprCap) * q.scale;
      var pix2 = cssW * px2 * cssH * px2, maxPix2 = 9.2e6;
      if (pix2 > maxPix2) px2 *= Math.sqrt(maxPix2 / pix2);
      var sw2 = Math.max(2, Math.round(cssW * px2)), sh2 = Math.max(2, Math.round(cssH * px2));
      this.sourceCanvas.width = sw2; this.sourceCanvas.height = sh2;
      if (this.sourceCtx) this.sourceCtx.setTransform(sw2 / cssW, 0, 0, sh2 / cssH, 0, 0);
      this._srcPxX = sw2 / cssW; this._srcPxY = sh2 / cssH;
    }
  };
  /* Direct scenes render at full native resolution on QHD and 4K displays at High:
     [Performance, Balanced, High, Ultra]. */
  var DIRECT_PIXEL_CAP = [2.1e6, 3.7e6, 8.4e6, 12.5e6];
  Renderer.prototype._sizeDirectOutput = function () {
    var q = this.quality, dpr = global.devicePixelRatio || 1, cssW = this.cssW, cssH = this.cssH, w, h;
    if (this.def && this.def.nativeRes) {
      // Starflight scenes: the monitor's native pixels (up to 3840x2160), independent of the quality profile.
      var nd = Math.max(1, dpr), k = Math.min(1, 3840 / (cssW * nd), 2160 / (cssH * nd));
      this.outPx = nd * k;
      w = Math.max(2, Math.round(cssW * nd * k)); h = Math.max(2, Math.round(cssH * nd * k));
    } else {
      var px = Math.min(dpr, q.dprCap) * q.density;
      var maxPix = DIRECT_PIXEL_CAP[q.detail] || 2.4e6, pix = cssW * px * cssH * px;
      if (pix > maxPix) px *= Math.sqrt(maxPix / pix);
      this.outPx = px;
      w = Math.max(2, Math.round(cssW * px)); h = Math.max(2, Math.round(cssH * px));
    }
    if (this.directCanvas && (this.directCanvas.width !== w || this.directCanvas.height !== h)) {
      this.directCanvas.width = w; this.directCanvas.height = h;
    }
    this.lastInfo.width = w; this.lastInfo.height = h;
    this.lastInfo.sourceW = w; this.lastInfo.sourceH = h;
  };
  Renderer.prototype._sizeOutputs = function () {
    if (this.direct) { this._sizeDirectOutput(); return; }
    var q = this.quality, dpr = global.devicePixelRatio || 1, cssW = this.cssW, cssH = this.cssH;
    this._initDisplayGL();
    // display resolution
    var opx = Math.min(dpr, q.dprCap);
    var maxOut = 9.2e6, pix = cssW * opx * cssH * opx;
    if (pix > maxOut) opx *= Math.sqrt(maxOut / pix);
    this.outPx = opx;
    var ow = Math.max(2, Math.round(cssW * opx)), oh = Math.max(2, Math.round(cssH * opx));
    if (this.displayCanvas.width !== ow || this.displayCanvas.height !== oh) {
      this.displayCanvas.width = ow; this.displayCanvas.height = oh;
    }
    // overlay resolution
    var vpx = Math.min(dpr, 1.6);
    var maxOv = 7.5e6, ovp = cssW * vpx * cssH * vpx;
    if (ovp > maxOv) vpx *= Math.sqrt(maxOv / ovp);
    this.ovPx = vpx;
    var vw = Math.max(2, Math.round(cssW * vpx)), vh = Math.max(2, Math.round(cssH * vpx));
    if (this.overlayCanvas.width !== vw || this.overlayCanvas.height !== vh) {
      this.overlayCanvas.width = vw; this.overlayCanvas.height = vh;
    }
    this.overlay.resize(cssW, cssH, vpx);
    if (this.postPipeline && this.postPipeline.ok) {
      this.postPipeline.resize(ow, oh, q.detail, ow, oh);
    }
    this.lastInfo.width = ow; this.lastInfo.height = oh;
    this.lastInfo.sourceW = this.sourceCanvas.width; this.lastInfo.sourceH = this.sourceCanvas.height;
  };
  Renderer.prototype._disposeScene = function () {
    this._sceneCtxToken++; this._ctxLost = false;   // retire context-loss handlers of the outgoing scene first
    if (this.scene && this.scene.dispose) { try { this.scene.dispose(); } catch (e) { } }
    this.scene = null;
    if (this.direct) {
      try {
        if (this.directGL) {
          var lose = this.directGL.getExtension('WEBGL_lose_context');
          if (lose) lose.loseContext();
        }
      } catch (e1) { }
      if (this.directCanvas && this.directCanvas.parentNode) this.directCanvas.parentNode.removeChild(this.directCanvas);
      this.directCanvas = null; this.directGL = null; this.directOk = false; this.direct = false;
      if (this.displayCanvas) this.displayCanvas.style.display = '';
      if (this.overlayCanvas) this.overlayCanvas.style.display = '';
    }
    this.sourceCtx = null; this.sourceGL = null; this.sourceCanvas = null;
  };
  /* Scenes with engine:'webgl2' draw their own HDR image straight to a dedicated canvas and
     present it directly, bypassing the shared post pipeline and overlay. */
  Renderer.prototype._blackDirect = function (gl) {
    this.scene = null; this.directOk = false;
    try {
      if (gl && this.directCanvas) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.directCanvas.width, this.directCanvas.height);
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      }
    } catch (e) { }
  };
  Renderer.prototype._mountDirect = function (def, params, palette, hasCustomBg, envInfo) {
    var cv = document.createElement('canvas');
    cv.className = 'fx-direct';
    cv.setAttribute('aria-hidden', 'true');
    this.directCanvas = cv; this.directGL = null; this.directOk = false;
    this.container.appendChild(cv);
    if (this.displayCanvas) this.displayCanvas.style.display = 'none';
    if (this.overlayCanvas) this.overlayCanvas.style.display = 'none';
    var gl = null;
    try {
      gl = cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    } catch (e) { gl = null; }
    var floatOK = false;
    if (gl) { try { floatOK = !!gl.getExtension('EXT_color_buffer_float'); } catch (e2) { floatOK = false; } }
    if (gl && floatOK) this.directGL = gl;
    if (gl) this._watchContext(cv, 'direct scene ' + def.id, this._sceneCtxToken);
    this._sizeDirectOutput();
    this.lastInfo.engine = 'webgl2'; this.lastInfo.fx = def.id;
    if (!this.directGL) { this._blackDirect(gl); return; }
    var Cls = FX.registry ? FX.registry[def.id] : null;
    if (!Cls) { this._blackDirect(gl); return; }
    var env = {
      w: this.cssW, h: this.cssH, pixelW: cv.width, pixelH: cv.height,
      params: params, palette: palette, quality: this.quality, hasCustomBg: hasCustomBg,
      accent: palette.colors[0], monitorIndex: envInfo.monitorIndex || 0, monitorCount: envInfo.monitorCount || 1,
      gl: this.directGL, canvas: cv
    };
    this.scene = new Cls(env);
    this.scene.params = params; this.scene.palette = palette; this.scene.quality = this.quality;
    this.scene.hasCustomBg = hasCustomBg;
    if (this.scene.resize) this.scene.resize();
    this.directOk = true;
  };
  Renderer.prototype._mount = function (def, params, palette, hasCustomBg, envInfo) {
    this._disposeScene();
    this.def = def;
    this._measure();
    if (def.engine === 'webgl2') {
      this.direct = true; this.sourceType = 'webgl2';
      this._mountDirect(def, params, palette, hasCustomBg, envInfo);
      return;
    }
    var source = document.createElement('canvas');
    this.sourceCanvas = source;
    var gl = null, ctx2d = null;
    if (def.engine === 'webgl') {
      gl = source.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
      if (!gl) throw new Error(def.name + ' needs WebGL, which is unavailable on this system.');
      this.sourceType = 'webgl'; this.sourceGL = gl; this.sourceCtx = null;
      this._watchContext(source, 'webgl scene ' + def.id, this._sceneCtxToken);
    } else {
      ctx2d = source.getContext('2d', { alpha: true });
      if (!ctx2d) throw new Error(def.name + ' needs a 2D canvas context.');
      this.sourceType = '2d'; this.sourceCtx = ctx2d; this.sourceGL = null;
    }
    this._sizeSource();
    this._sizeOutputs();
    var Cls = FX.registry ? FX.registry[def.id] : null;
    if (!Cls) throw new Error('Scene "' + def.id + '" is not registered.');
    var env = {
      w: this.cssW, h: this.cssH, pixelW: source.width, pixelH: source.height,
      params: params, palette: palette, quality: this.quality, hasCustomBg: hasCustomBg,
      accent: palette.colors[0], monitorIndex: envInfo.monitorIndex || 0, monitorCount: envInfo.monitorCount || 1,
      gl: gl, canvas: source
    };
    this.scene = new Cls(env);
    this.scene.params = params; this.scene.palette = palette; this.scene.quality = this.quality;
    this.scene.hasCustomBg = hasCustomBg;
    this.lastInfo.engine = def.engine;
    this.lastInfo.fx = def.id;
  };
  Renderer.prototype.configure = function (settings, envInfo) {
    envInfo = envInfo || {};
    var def = FX.effectById(settings.effectId);
    var params = settings.effectParams[def.id] || FX.paramsFor(def, null);
    var palette = FX.getPalette(def, params.palette);
    var q = FX.QUALITY[settings.render.quality] || FX.QUALITY.high;
    var hasCustomBg = settings.background.mode !== 'none';
    if (!this.scene || !this.def || this.def.id !== def.id) {
      this.quality = q;
      this._mount(def, params, palette, hasCustomBg, envInfo);
    } else {
      var qualityChanged = this.quality.id !== q.id;
      this.quality = q;
      this.scene.params = params; this.scene.palette = palette; this.scene.quality = q; this.scene.hasCustomBg = hasCustomBg;
      if (this.scene.setEnv) this.scene.setEnv({ palette: palette, hasCustomBg: hasCustomBg });
      if (qualityChanged) {
        this._measure();
        if (this.direct) this._sizeOutputs();
        else { this._sizeSource(); this._sizeOutputs(); }
        var pw = this.sourceCanvas ? this.sourceCanvas.width : (this.directCanvas ? this.directCanvas.width : 0);
        var ph = this.sourceCanvas ? this.sourceCanvas.height : (this.directCanvas ? this.directCanvas.height : 0);
        if (this.scene.resize) this.scene.resize(this.cssW, this.cssH, pw, ph);
      }
    }
    this.settings = settings; this.params = params; this.palette = palette;
    this.post = settings.post; this.def = def;
  };
  Renderer.prototype.resize = function () {
    if (!this.scene && !this.direct) return;
    this._measure();
    if (this.direct) {
      this._sizeOutputs();
      if (this.scene) {
        if (this.scene.resize) this.scene.resize(this.cssW, this.cssH, this.directCanvas.width, this.directCanvas.height);
      } else {
        this._blackDirect(this.directGL);
      }
      return;
    }
    this._sizeSource(); this._sizeOutputs();
    if (this.scene.resize) this.scene.resize(this.cssW, this.cssH, this.sourceCanvas.width, this.sourceCanvas.height);
  };
  Renderer.prototype.frame = function (t, dt) {
    if (this.direct) {
      if (this.scene) this.scene.render(null, t, dt);
      return;
    }
    if (!this.scene) return;
    if (this.sourceType === '2d') {
      // scenes manage their own clearing; guarantee a clean slate if one forgets
      this.sourceCtx.save();
      this.scene.render(this.sourceCtx, t, dt);
      this.sourceCtx.restore();
    } else {
      this.scene.render(null, t, dt);
    }
    var post = this.post || FX.defaultPost();
    // scenes that must stay pixel-exact (the clock) skip glow, grading and grain entirely
    if (this.def && this.def.cleanPost) post = Object.assign({}, post, { enabled: false });
    var glPost = !!(this.postPipeline && this.postPipeline.ok);
    if (glPost) {
      this.postPipeline.render(this.sourceCanvas, this.sourceType, post, dt, this.quality.detail, t);
    } else if (this.fallback2d) {
      var c = this.displayCanvas, g = this.fallback2d;
      if (c.width !== this.sourceCanvas.width || c.height !== this.sourceCanvas.height) {
        // keep output at intended resolution; drawImage scales
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, c.width, c.height);
      g.imageSmoothingEnabled = true;
      // canvas fallback: Non-black brightness via the 2D filter (brightness() multiplies colour, black stays black)
      var nbF = (FX.tuning && FX.tuning.nonBlack) || 1;
      if (nbF !== 1 && typeof g.filter === 'string') g.filter = 'brightness(' + nbF.toFixed(3) + ')';
      g.drawImage(this.sourceCanvas, 0, 0, c.width, c.height);
      if (typeof g.filter === 'string') g.filter = 'none';
    }
    // when the WebGL post pipeline is active it adds the film grain itself (luminance-gated, so true black
    // stays exactly #000); the 2D overlay only keeps grain for the canvas fallback path
    this.overlay.draw(post, this.palette, t, this.quality.detail, this.quality, { grainInShader: glPost });
  };
  Renderer.prototype.getInfo = function () {
    return {
      width: this.lastInfo.width, height: this.lastInfo.height, sourceW: this.lastInfo.sourceW, sourceH: this.lastInfo.sourceH,
      engine: this.lastInfo.engine, fx: this.def ? this.def.id : '', quality: this.quality ? this.quality.id : '',
      post: this.direct ? false : !!(this.postPipeline && this.postPipeline.ok),
      direct: this.direct
    };
  };

  FX.Renderer = Renderer;
  FX.PostPipeline = PostPipeline;
  FX.Overlay = Overlay;

})(window);
