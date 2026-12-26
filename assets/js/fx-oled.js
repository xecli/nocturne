/* Nocturne — WebGL2 scenes for OLED displays.
   WebGL2 scenes with their own HDR pipeline (bloom, filmic curve, dither) presented straight
   to a dedicated display canvas. */
(function (global) {
  'use strict';
  var FX = global.NocturneFX, U = FX.util;
  var D2R = Math.PI / 180;

  /* ------------------------------------------------------------------ */
  /* WebGL2 helpers                                                      */
  /* ------------------------------------------------------------------ */
  var VS2 = '#version 300 es\nout vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}';
  var HEAD = '#version 300 es\nprecision highp float;precision highp sampler2D;in vec2 uv;out vec4 o;\n';

  function mkProg(gl, fs, vs) {
    var p = gl.createProgram(), shaders = [];
    [[gl.VERTEX_SHADER, vs || VS2], [gl.FRAGMENT_SHADER, HEAD + fs]].forEach(function (pair) {
      var sh = gl.createShader(pair[0]);
      gl.shaderSource(sh, pair[1]); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        var log = gl.getShaderInfoLog(sh); gl.deleteShader(sh);
        throw new Error('OLED scene shader: ' + log);
      }
      gl.attachShader(p, sh); shaders.push(sh);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('OLED scene link: ' + gl.getProgramInfoLog(p));
    shaders.forEach(function (s) { gl.deleteShader(s); });
    var u = {};
    return { p: p, u: function (n) { return n in u ? u[n] : (u[n] = gl.getUniformLocation(p, n)); } };
  }
  function mkTarget(gl, w, h) {
    var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    var f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    return { t: t, f: f, w: w, h: h };
  }
  function delTarget(gl, t) { if (!t) return; try { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); } catch (e) { } }
  function pairT(gl, w, h) { return { a: mkTarget(gl, w, h), b: mkTarget(gl, w, h), swap: function () { var x = this.a; this.a = this.b; this.b = x; } }; }
  function freePair(gl, p) { if (p) { delTarget(gl, p.a); delTarget(gl, p.b); } }
  function useProg(gl, P, out, W, H, tex, uni) {
    gl.useProgram(P.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.f : null);
    gl.viewport(0, 0, out ? out.w : W, out ? out.h : H);
    var i = 0, n, v;
    if (tex) for (n in tex) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex[n].t); gl.uniform1i(P.u(n), i++); }
    if (uni) for (n in uni) {
      v = uni[n];
      if (typeof v === 'number') gl.uniform1f(P.u(n), v);
      else if (v.length === 2) gl.uniform2fv(P.u(n), v);
      else if (v.length === 3) gl.uniform3fv(P.u(n), v);
      else if (v.length === 4) gl.uniform4fv(P.u(n), v);
    }
  }
  function drawTri(gl) { gl.drawArrays(gl.TRIANGLES, 0, 3); }
  function delProgs(gl, list) { if (!list) return; for (var i = 0; i < list.length; i++) { try { gl.deleteProgram(list[i].p); } catch (e) { } } }
  function bindContext(canvas, self, onRestore) {
    self._lostH = function (e) { e.preventDefault(); self.lost = true; self.ready = false; };
    self._restH = function () { self.lost = false; try { onRestore(); self.resize(); } catch (e) { } };
    canvas.addEventListener('webglcontextlost', self._lostH);
    canvas.addEventListener('webglcontextrestored', self._restH);
  }
  function unbindContext(self) {
    if (self.canvas) {
      if (self._lostH) self.canvas.removeEventListener('webglcontextlost', self._lostH);
      if (self._restH) self.canvas.removeEventListener('webglcontextrestored', self._restH);
    }
    self._lostH = null; self._restH = null;
  }

  /* ------------------------------------------------------------------ */
  /* Shared HDR finish: bloom pyramid -> filmic tonemap -> dither        */
  /* ------------------------------------------------------------------ */
  var DOWN_FS = 'uniform sampler2D s;uniform vec2 px;void main(){o=.25*(texture(s,uv+px*vec2(-1,-1))+texture(s,uv+px*vec2(1,-1))+texture(s,uv+px*vec2(-1,1))+texture(s,uv+px*vec2(1,1)));}';
  var UP_FS = 'uniform sampler2D s;uniform vec2 px;uniform float w;void main(){vec4 c=texture(s,uv)*4.;c+=2.*(texture(s,uv+vec2(px.x,0))+texture(s,uv-vec2(px.x,0))+texture(s,uv+vec2(0,px.y))+texture(s,uv-vec2(0,px.y)));c+=texture(s,uv+px)+texture(s,uv-px)+texture(s,uv+vec2(px.x,-px.y))+texture(s,uv+vec2(-px.x,px.y));o=c/16.*w;}';
  var COMP_FS = 'uniform sampler2D s,bl;uniform float glow,expo,fade,seed,hole,t,uDrift,uNb;uniform vec2 res;void main(){' +
    'vec2 p=(uv*res-.5*res)/min(res.x,res.y)-uDrift*vec2(sin(t*.031),cos(t*.027));' +
    'float m0=mix(1.,smoothstep(.2135,.2165,length(p)),hole);' +
    'vec3 c=(texture(s,uv).rgb+texture(bl,uv).rgb*glow)*m0;' +
    'c=max(c*expo-.004,0.);' +
    'float m=max(c.r,max(c.g,c.b));' +
    'if(m>0.){float mm=(m*(2.51*m+.03))/(m*(2.43*m+.59)+.14);vec3 tt=c*(mm/m);c=mix(tt,vec3(mm),smoothstep(1.5,9.,m));}' +
    'c=pow(clamp(c,0.,1.),vec3(1./2.2))*fade;' +
    // Non-black brightness: multiplies colour/mid-tones in display space; true black (0) stays exactly 0.
    'c=clamp(c*uNb,0.,1.);' +
    'float n=fract(sin(dot(gl_FragCoord.xy+seed,vec2(12.9898,78.233)))*43758.5453)+fract(sin(dot(gl_FragCoord.xy-seed,vec2(39.3468,11.135)))*24634.6345)-1.;' +
    'o=vec4(c+n/255.*step(.004,max(c.r,max(c.g,c.b))),1);}';

  function Finish(gl) {
    this.gl = gl;
    this.down = mkProg(gl, DOWN_FS); this.up = mkProg(gl, UP_FS); this.comp = mkProg(gl, COMP_FS);
    this.hdr = null; this.mips = []; this.W = 0; this.H = 0;
  }
  Finish.prototype.resize = function (W, H) {
    var gl = this.gl; this.disposeTargets();
    this.W = W; this.H = H;
    this.hdr = mkTarget(gl, W, H); this.mips = [];
    var a = W >> 1, b = H >> 1;
    for (var i = 0; i < 6 && a > 4 && b > 4; i++) { this.mips.push(mkTarget(gl, a, b)); a >>= 1; b >>= 1; }
  };
  Finish.prototype.disposeTargets = function () {
    var gl = this.gl; delTarget(gl, this.hdr); this.hdr = null;
    for (var i = 0; i < this.mips.length; i++) delTarget(gl, this.mips[i]);
    this.mips = [];
  };
  Finish.prototype.dispose = function () {
    this.disposeTargets(); delProgs(this.gl, [this.down, this.up, this.comp]);
  };
  Finish.prototype.render = function (o) {
    var gl = this.gl, W = this.W, H = this.H, i, m, src = this.hdr;
    if (!this.hdr || !this.mips.length) return;
    for (i = 0; i < this.mips.length; i++) {
      m = this.mips[i];
      useProg(gl, this.down, m, W, H, { s: src }, { px: [0.5 / m.w, 0.5 / m.h] }); drawTri(gl); src = m;
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (i = this.mips.length - 1; i > 0; i--) {
      m = this.mips[i];
      useProg(gl, this.up, this.mips[i - 1], W, H, { s: m }, { px: [1 / m.w, 1 / m.h], w: 0.75 }); drawTri(gl);
    }
    gl.disable(gl.BLEND);
    useProg(gl, this.comp, null, W, H, { s: this.hdr, bl: this.mips[0] }, {
      glow: o.lookGlow / 2.5 * o.glow, expo: o.lookExpo * (0.8 + 0.2 * o.glow),
      fade: o.fade, seed: o.seed, hole: o.hole ? 1 : 0, t: o.time, res: [W, H], uDrift: o.drift || 0,
      uNb: o.nb === undefined ? ((FX.tuning && FX.tuning.nonBlack) || 1) : o.nb
    });
    drawTri(gl);
  };

  /* ------------------------------------------------------------------ */
  /* INK — stable fluid solver with MacCormack dye advection             */
  /* ------------------------------------------------------------------ */
  var INK_SPLAT = 'uniform sampler2D src;uniform vec2 pos,dir;uniform vec3 val;uniform float asp,rad,isVel;void main(){vec2 d=uv-pos;d.x*=asp;float g=exp(-dot(d,d)/rad);vec4 s=texture(src,uv);if(isVel>.5)s.xy=mix(s.xy,dir,g*.6);else s.rgb=mix(s.rgb,max(s.rgb,val),g);o=s;}';
  var INK_CURL = 'uniform sampler2D v;uniform vec2 px;void main(){o=vec4(.5*(texture(v,uv+vec2(px.x,0)).y-texture(v,uv-vec2(px.x,0)).y-texture(v,uv+vec2(0,px.y)).x+texture(v,uv-vec2(0,px.y)).x),0,0,1);}';
  var INK_VORT = 'uniform sampler2D v,c;uniform vec2 px;uniform float dt;void main(){float L=texture(c,uv-vec2(px.x,0)).x,R=texture(c,uv+vec2(px.x,0)).x,B=texture(c,uv-vec2(0,px.y)).x,T=texture(c,uv+vec2(0,px.y)).x,C=texture(c,uv).x;vec2 f=vec2(abs(T)-abs(B),abs(L)-abs(R));f/=length(f)+1e-4;o=vec4(texture(v,uv).xy+f*C*3.5*dt,0,1);}';
  var INK_DIV = 'uniform sampler2D v;uniform vec2 px;void main(){o=vec4(.5*(texture(v,uv+vec2(px.x,0)).x-texture(v,uv-vec2(px.x,0)).x+texture(v,uv+vec2(0,px.y)).y-texture(v,uv-vec2(0,px.y)).y),0,0,1);}';
  var INK_JAC = 'uniform sampler2D p,d;uniform vec2 px;void main(){o=vec4((texture(p,uv-vec2(px.x,0)).x+texture(p,uv+vec2(px.x,0)).x+texture(p,uv-vec2(0,px.y)).x+texture(p,uv+vec2(0,px.y)).x-texture(d,uv).x)*.25,0,0,1);}';
  var INK_GRAD = 'uniform sampler2D v,p;uniform vec2 px;void main(){o=vec4(texture(v,uv).xy-.5*vec2(texture(p,uv+vec2(px.x,0)).x-texture(p,uv-vec2(px.x,0)).x,texture(p,uv+vec2(0,px.y)).x-texture(p,uv-vec2(0,px.y)).x),0,1);}';
  var INK_ADV = 'uniform sampler2D v,s;uniform vec2 px;uniform float dt,keep;void main(){vec2 m=uv-.5*dt*texture(v,uv).xy*px;vec2 q=uv-dt*texture(v,m).xy*px;vec2 e=smoothstep(vec2(0),vec2(.04),uv)*smoothstep(vec2(0),vec2(.04),1.-uv);o=texture(s,q)*keep*mix(.97,1.,e.x*e.y);}';
  var INK_MAC = 'uniform sampler2D v,s,f;uniform vec2 px,dpx;uniform float dt,keep;void main(){vec2 V=texture(v,uv).xy*px;vec2 q=uv-dt*V;vec4 fw=texture(f,uv),back=texture(f,uv+dt*V);vec2 c=(floor(q/dpx-.5)+.5)*dpx;vec4 a=texture(s,c),b=texture(s,c+vec2(dpx.x,0)),d=texture(s,c+vec2(0,dpx.y)),e=texture(s,c+dpx);vec4 lo=min(min(a,b),min(d,e)),hi=max(max(a,b),max(d,e));vec4 r=clamp(fw+.5*(texture(s,uv)-back),lo,hi);vec2 m=smoothstep(vec2(0),vec2(.05),uv)*smoothstep(vec2(0),vec2(.05),1.-uv);o=max(r*keep*mix(.97,1.,m.x*m.y)-.00012,0.);}';
  var INK_SHOW = 'uniform sampler2D d;uniform vec2 px;uniform float gain;void main(){vec3 c=texture(d,uv).rgb;const vec3 W=vec3(.3,.55,.15);float x=dot(texture(d,uv+vec2(px.x,0)).rgb-texture(d,uv-vec2(px.x,0)).rgb,W);float y=dot(texture(d,uv+vec2(0,px.y)).rgb-texture(d,uv-vec2(0,px.y)).rgb,W);vec3 n=normalize(vec3(-x,-y,.09));float l=max(dot(n,normalize(vec3(-.5,.6,.65))),0.);float m=dot(c,W);vec3 col=c*(.35+.9*c)*(.4+.9*l)+pow(l,30.)*c*1.2*smoothstep(.04,.5,m);o=vec4(col*smoothstep(.004,.06,m)*gain,1);}';

  function InkScene(env) {
    FX.Scene.call(this, env);
    this.gl = env.gl; this.canvas = env.canvas; this.lost = false; this.ready = false;
    this.F = null; this.W = 0; this.H = 0; this._lastW = 0; this._lastH = 0;
    this.time = 0; this.fade = 0; this.warm = 0; this.warmDt = 1 / 30;
    var self = this;
    bindContext(this.canvas, this, function () { self._lastW = 0; self._lastH = 0; self.initGL(); });
    this.initGL();
  }
  InkScene.prototype = Object.create(FX.Scene.prototype); InkScene.prototype.constructor = InkScene;
  InkScene.prototype.initGL = function () {
    var gl = this.gl;
    this.splat = mkProg(gl, INK_SPLAT); this.curlP = mkProg(gl, INK_CURL); this.vortP = mkProg(gl, INK_VORT);
    this.divP = mkProg(gl, INK_DIV); this.jacP = mkProg(gl, INK_JAC); this.gradP = mkProg(gl, INK_GRAD);
    this.advP = mkProg(gl, INK_ADV); this.macP = mkProg(gl, INK_MAC); this.showP = mkProg(gl, INK_SHOW);
    this.finish = new Finish(gl);
  };
  InkScene.prototype.dispose = function () {
    unbindContext(this);
    var gl = this.gl; if (!gl) return;
    this.ready = false;
    if (this.F) {
      freePair(gl, this.F.v); freePair(gl, this.F.p); freePair(gl, this.F.d); delTarget(gl, this.F.c); delTarget(gl, this.F.dv); delTarget(gl, this.F.f); this.F = null;
    }
    if (this.finish) { this.finish.dispose(); this.finish = null; }
    delProgs(gl, [this.splat, this.curlP, this.vortP, this.divP, this.jacP, this.gradP, this.advP, this.macP, this.showP]);
  };
  InkScene.prototype.initSolver = function (W, H) {
    var gl = this.gl, old = this.F;
    if (old) { freePair(gl, old.v); freePair(gl, old.p); freePair(gl, old.d); delTarget(gl, old.c); delTarget(gl, old.dv); delTarget(gl, old.f); }
    this.finish.resize(W, H);
    var a = W / H, s = a >= 1 ? [Math.round(256 * a), 256] : [256, Math.round(256 / a)];
    var k = Math.min(1, 1100 / Math.min(W, H)), dw = Math.round(W * k), dh = Math.round(H * k);
    this.F = {
      a: a, v: pairT(gl, s[0], s[1]), p: pairT(gl, s[0], s[1]), c: mkTarget(gl, s[0], s[1]), dv: mkTarget(gl, s[0], s[1]),
      d: pairT(gl, dw, dh), f: mkTarget(gl, dw, dh), px: [1 / s[0], 1 / s[1]], dpx: [1 / dw, 1 / dh], t: 0, acc: 0
    };
    this.W = W; this.H = H;
    this.warm = 420;           // study warms 420 steps; we spread them over frames
    this.warmDt = 1 / 30;
    if (old) this.fade = Math.min(this.fade, 0.25);
  };
  InkScene.prototype.resize = function () {
    if (this.lost || !this.gl) return;
    var W = this.canvas.width, H = this.canvas.height;
    if (!W || !H) return;
    if (this.F && W === this._lastW && H === this._lastH) return;
    this._lastW = W; this._lastH = H;
    this.initSolver(W, H);
    this.ready = true;
  };
  InkScene.prototype.inkStep = function (dt) {
    var gl = this.gl, F = this.F, t, v = F.v, d = F.d, p = F.p, px = F.px;
    if (!F) return;
    F.t += dt; t = F.t;
    var ink = (this.palette && this.palette.extra && this.palette.extra.ink) || [[.02, .55, .75], [.85, .06, .32], [.95, .48, .06], [.22, .12, .85]];
    var nCol = ink.length;
    for (var i = 0; i < 3; i++) {
      var ph = t * .075 + i * 2.0944, rx = .30 + .07 * Math.sin(t * .11 + i);
      var x = .5 + rx * Math.cos(ph) * (F.a < 1 ? 1.2 : 1), y = .5 + .30 * Math.sin(ph + Math.sin(t * .09 + i * 2) * .5);
      var ang = Math.atan2(.5 - y, (.5 - x) * F.a) + 1.05 + .9 * Math.sin(t * .47 + i * 2.4);
      var sp = 85 + 30 * Math.sin(t * .8 + i), dir = [Math.cos(ang) * sp, Math.sin(ang) * sp];
      var q = ((t * .025 + i * 1.7) % nCol + nCol) % nCol, j = Math.floor(q), f = q - j;
      var ca = ink[j], cb = ink[(j + 1) % nCol];
      var pulse = .72 + .28 * Math.sin(t * 2.1 + i * 3);
      useProg(gl, this.splat, v.b, this.W, this.H, { src: v.a }, { pos: [x, y], dir: dir, val: [0, 0, 0], asp: F.a, rad: .0022, isVel: 1 }); drawTri(gl); v.swap();
      useProg(gl, this.splat, d.b, this.W, this.H, { src: d.a }, { pos: [x, y], dir: [0, 0], val: [(ca[0] + (cb[0] - ca[0]) * f) * pulse, (ca[1] + (cb[1] - ca[1]) * f) * pulse, (ca[2] + (cb[2] - ca[2]) * f) * pulse], asp: F.a, rad: .00018, isVel: 0 }); drawTri(gl); d.swap();
    }
    useProg(gl, this.curlP, F.c, this.W, this.H, { v: v.a }, { px: px }); drawTri(gl);
    useProg(gl, this.vortP, v.b, this.W, this.H, { v: v.a, c: F.c }, { px: px, dt: dt }); drawTri(gl); v.swap();
    useProg(gl, this.divP, F.dv, this.W, this.H, { v: v.a }, { px: px }); drawTri(gl);
    for (var k = 0; k < 22; k++) { useProg(gl, this.jacP, p.b, this.W, this.H, { p: p.a, d: F.dv }, { px: px }); drawTri(gl); p.swap(); }
    useProg(gl, this.gradP, v.b, this.W, this.H, { v: v.a, p: p.a }, { px: px }); drawTri(gl); v.swap();
    useProg(gl, this.advP, v.b, this.W, this.H, { v: v.a, s: v.a }, { px: px, dt: dt, keep: Math.exp(-.22 * dt) }); drawTri(gl); v.swap();
    useProg(gl, this.advP, F.f, this.W, this.H, { v: v.a, s: d.a }, { px: px, dt: dt, keep: 1 }); drawTri(gl);
    useProg(gl, this.macP, d.b, this.W, this.H, { v: v.a, s: d.a, f: F.f }, { px: px, dpx: F.dpx, dt: dt, keep: Math.exp(-.11 * dt) }); drawTri(gl); d.swap();
  };
  InkScene.prototype.render = function (ctx, t, dt) {
    if (this.lost || !this.F || !this.ready) return;
    var gl = this.gl, p = this.params, speed = p.speed || 1, glow = p.glow || 1, detail = this.quality.detail;
    dt = Math.min(dt, 0.1);
    this.time += dt * speed;
    this.fade = Math.min(1, this.fade + dt * 2.6);
    if (this.warm > 0) {
      var per = [5, 7, 9, 11][detail] || 9, n = Math.min(this.warm, per);
      for (var i = 0; i < n; i++) this.inkStep(this.warmDt);
      this.warm -= n;
    } else {
      this.F.acc = Math.min(this.F.acc + dt * speed, 0.08);
      var guard = 0;
      while (this.F.acc >= 1 / 60 && guard < 6) { this.inkStep(1 / 60); this.F.acc -= 1 / 60; guard++; }
      if (guard >= 6) this.F.acc = 0;
    }
    useProg(gl, this.showP, this.finish.hdr, this.W, this.H, { d: this.F.d.a }, { px: this.F.dpx, gain: glow });
    drawTri(gl);
    this.finish.render({ lookGlow: .22, lookExpo: 1.15, glow: glow, fade: this.fade, seed: (this.time * 60) % 97, hole: 0, time: this.time, drift: 0 });
  };

  /* ------------------------------------------------------------------ */
  /* SILK — 2 ribbons x instanced additive 1 px line strips              */
  /* ------------------------------------------------------------------ */
  var SILK_PTS = 480;
  var SILK_VS = '#version 300 es\nprecision highp float;uniform float t,asp,gain,k,uLines;uniform vec3 uA0,uA1,uB0,uB1;out vec3 col;void main(){' +
    'float u=float(gl_VertexID)/' + (SILK_PTS - 1) + '.;float v=float(gl_InstanceID)/(uLines-1.)-.5;float x=(u-.5)*4.6;float ph=k*2.3;' +
    'vec3 sp=vec3(x,.42*sin(x*1.15+t*.21+ph)+.20*sin(x*2.3-t*.17+ph*2.)+(k-.5)*.22,.35*sin(x*.9-t*.13+ph));' +
    'float th=x*1.35+t*.19+ph+.8*sin(x*.7-t*.11);float w=.20+.62*pow(.5+.5*sin(x*1.4+t*.15+ph*1.7),2.);' +
    'vec3 p=sp+vec3(0,cos(th),sin(th))*v*w;p.y+=.035*sin(x*4.+v*5.+t*.4+ph)*w;float persp=2.6/(2.6-p.z);' +
    'float s=min(1.,asp/1.5);gl_Position=vec4(p.x*persp/asp*s*1.05,p.y*persp*.95*s,0,1);' +
    'vec3 a=mix(uA0,uA1,smoothstep(.2,.8,u+.12*sin(t*.09)));vec3 b=mix(uB0,uB1,smoothstep(.25,.85,u+.12*sin(t*.07+2.)));' +
    'float edge=.35+1.6*pow(abs(v)*2.,10.);float grain=.65+.35*sin(v*97.+k*4.);' +
    'col=mix(a,b,k)*gain*edge*grain*smoothstep(0.,.18,u)*smoothstep(1.,.82,u)*persp*persp;}';
  var SILK_FS = 'in vec3 col;void main(){o=vec4(col,1);}';

  function SilkScene(env) {
    FX.Scene.call(this, env);
    this.gl = env.gl; this.canvas = env.canvas; this.lost = false; this.ready = false; this.time = 0; this.fade = 0;
    var self = this;
    bindContext(this.canvas, this, function () { self.initGL(); });
    this.initGL();
  }
  SilkScene.prototype = Object.create(FX.Scene.prototype); SilkScene.prototype.constructor = SilkScene;
  SilkScene.prototype.initGL = function () { this.silk = mkProg(this.gl, SILK_FS, SILK_VS); this.finish = new Finish(this.gl); };
  SilkScene.prototype.dispose = function () { unbindContext(this); this.ready = false; if (this.finish) { this.finish.dispose(); this.finish = null; } delProgs(this.gl, [this.silk]); };
  SilkScene.prototype.resize = function () {
    if (this.lost || !this.gl) return;
    var W = this.canvas.width, H = this.canvas.height; if (!W || !H) return;
    if (this.ready && W === this.W && H === this.H) return;
    this.W = W; this.H = H; this.finish.resize(W, H); this.ready = true;
  };
  SilkScene.prototype.render = function (ctx, t, dt) {
    if (this.lost || !this.ready) return;
    var gl = this.gl, p = this.params, p2 = this.palette.extra, W = this.W, H = this.H, detail = this.quality.detail;
    var speed = p.speed || 1, glow = p.glow || 1;
    dt = Math.min(dt, 0.1); this.time += dt * speed; this.fade = Math.min(1, this.fade + dt * 2.4);
    var lines = [140, 200, 260, 300][detail] || 260;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.finish.hdr.f); gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.silk.p); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform1f(this.silk.u('t'), this.time); gl.uniform1f(this.silk.u('asp'), W / H);
    gl.uniform1f(this.silk.u('gain'), .085 * Math.min(2, H / 900) * glow);
    gl.uniform1f(this.silk.u('uLines'), lines);
    gl.uniform3fv(this.silk.u('uA0'), p2.a0); gl.uniform3fv(this.silk.u('uA1'), p2.a1);
    gl.uniform3fv(this.silk.u('uB0'), p2.b0); gl.uniform3fv(this.silk.u('uB1'), p2.b1);
    gl.uniform1f(this.silk.u('k'), 0); gl.drawArraysInstanced(gl.LINE_STRIP, 0, SILK_PTS, lines);
    gl.uniform1f(this.silk.u('k'), 1); gl.drawArraysInstanced(gl.LINE_STRIP, 0, SILK_PTS, lines);
    gl.disable(gl.BLEND);
    this.finish.render({ lookGlow: .55, lookExpo: 1.1, glow: glow, fade: this.fade, seed: (this.time * 60) % 97, hole: 0, time: this.time, drift: 0 });
  };

  /* Shared 3D value noise for the shader scenes below. */
  var NOISE = 'float h(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}float n3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n3(p);p=p*2.03+1.7;a*=.5;}return s;}';
  /* ------------------------------------------------------------------ */
  /* OBSIDIAN — raymarched smooth-blended spheres, studio-light reflections */
  /* ------------------------------------------------------------------ */
  var OBS_FS = 'uniform float t;uniform vec2 res;uniform float uFilm,uSteps;uniform vec3 uL0,uL1,uL2,uL3;' +
    'float smin(float a,float b,float k){float q=clamp(.5+.5*(b-a)/k,0.,1.);return mix(b,a,q)-k*q*(1.-q);}' +
    'vec3 B[6];float Rr[6];' +
    'float map(vec3 p){float d=length(p-B[0])-Rr[0];for(int i=1;i<6;i++)d=smin(d,length(p-B[i])-Rr[i],.42);return d+.022*sin(p.x*4.+t*.5)*sin(p.y*4.3-t*.4)*sin(p.z*3.7+t*.3);}' +
    'float box(vec3 r,vec3 c,vec2 sz){vec3 u=normalize(cross(vec3(0,1,0),c)),w=cross(c,u);float f=dot(r,c);if(f<=0.)return 0.;vec2 q=abs(vec2(dot(r,u),dot(r,w))/f)-sz;return 1.-smoothstep(-.05,.09,max(q.x,q.y));}' +
    'vec3 env(vec3 r){vec3 c=uL0*box(r,normalize(vec3(-.7,.65,.35)),vec2(.55,.10))*3.2;c+=uL1*box(r,normalize(vec3(.95,.05,-.25)),vec2(.09,.9))*3.0;c+=uL2*box(r,normalize(vec3(-.55,-.7,-.45)),vec2(.8,.07))*2.6;c+=uL3*box(r,normalize(vec3(.35,-.3,.9)),vec2(.05,.5))*1.4;return c;}' +
    'void main(){vec2 p=(uv*res-.5*res)/min(res.x,res.y);' +
    'for(int i=0;i<6;i++){float f=float(i);float s=t*(.11+.013*f)+f*1.9;B[i]=vec3(.82*sin(s*1.1+f),.55*sin(s*.83+f*2.1),.45*cos(s*.97+f*.7));Rr[i]=.30+.13*fract(f*.618);}B[0]*=.25;Rr[0]=.60;' +
    'vec3 ro=vec3(0,0,4.2),rd=normalize(vec3(p,-1.55));float b=dot(ro,rd),disc=b*b-dot(ro,ro)+4.0;vec3 col=vec3(0);' +
    'if(disc>0.){float d=-b-sqrt(disc),end=-b+sqrt(disc),mn=1e3,md=d;bool hit=false;' +
    'for(int i=0;i<90;i++){if(float(i)>=uSteps)break;float m=map(ro+rd*d);float rel=m/d;if(rel<mn){mn=rel;md=d;}if(m<.0008){hit=true;break;}d+=m*.9;if(d>end)break;}' +
    'float aa=1.3/(min(res.x,res.y)*1.55);float cov=hit?1.:1.-smoothstep(0.,aa,mn);' +
    'if(cov>0.){vec3 q=ro+rd*(hit?d:md);vec2 e=vec2(.0025,-.0025);vec3 n=normalize(e.xyy*map(q+e.xyy)+e.yyx*map(q+e.yyx)+e.yxy*map(q+e.yxy)+e.xxx*map(q+e.xxx));' +
    'float nv=clamp(dot(n,-rd),0.,1.);float fr=pow(1.-nv,3.);vec3 film=.5+.5*cos(6.2831*(vec3(0,.33,.67)+nv*1.35+.12*n.y+t*.012+uFilm));' +
    'col=env(reflect(rd,n))*(.16+.84*fr+.12)+film*fr*.42;col*=cov;}}o=vec4(col,1);}';

  function ObsidianScene(env) {
    FX.Scene.call(this, env);
    this.gl = env.gl; this.canvas = env.canvas; this.lost = false; this.ready = false; this.time = 0; this.fade = 0;
    var self = this;
    bindContext(this.canvas, this, function () { self.initGL(); });
    this.initGL();
  }
  ObsidianScene.prototype = Object.create(FX.Scene.prototype); ObsidianScene.prototype.constructor = ObsidianScene;
  ObsidianScene.prototype.initGL = function () { this.obs = mkProg(this.gl, OBS_FS); this.finish = new Finish(this.gl); };
  ObsidianScene.prototype.dispose = function () { unbindContext(this); this.ready = false; if (this.finish) { this.finish.dispose(); this.finish = null; } delProgs(this.gl, [this.obs]); };
  ObsidianScene.prototype.resize = function () {
    if (this.lost || !this.gl) return;
    var W = this.canvas.width, H = this.canvas.height; if (!W || !H) return;
    if (this.ready && W === this.W && H === this.H) return;
    this.W = W; this.H = H; this.finish.resize(W, H); this.ready = true;
  };
  ObsidianScene.prototype.render = function (ctx, t, dt) {
    if (this.lost || !this.ready) return;
    var gl = this.gl, p = this.params, e = this.palette.extra, W = this.W, H = this.H, detail = this.quality.detail;
    var speed = p.speed || 1, glow = p.glow || 1, L = e.lights;
    dt = Math.min(dt, 0.1); this.time += dt * speed; this.fade = Math.min(1, this.fade + dt * 2.4);
    var steps = [40, 56, 74, 90][detail] || 90;
    useProg(gl, this.obs, this.finish.hdr, W, H, {}, {
      t: this.time, res: [W, H], uSteps: steps, uFilm: e.film || 0,
      uL0: L[0], uL1: L[1], uL2: L[2], uL3: L[3]
    });
    drawTri(gl);
    this.finish.render({ lookGlow: .42, lookExpo: 1.0, glow: glow, fade: this.fade, seed: (this.time * 60) % 97, hole: 0, time: this.time, drift: 0 });
  };

  /* ------------------------------------------------------------------ */
  /* STARFLIGHT — instanced star field: Starfield (flight) and Deep Sky  */
  /* ------------------------------------------------------------------ */
  /* Ported from the companion starfield studies. Every star is an analytic Gaussian capsule
     (an instanced quad swept from its previous position to its current one) drawn additively
     into a half-float target, then rolled off, gamma-encoded, dithered and cut to exact black.
     There is no fog, bloom or backdrop layer: all structure, including the galactic band and
     its dust lanes, is made of stars. Rendered at the monitor's native pixels up to 3840x2160. */
  var SF_HEAD = '#version 300 es\nprecision highp float;precision highp sampler2D;\n';
  function mkProgRaw(gl, vs, fs) {
    var p = gl.createProgram(), shaders = [];
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (pair) {
      var sh = gl.createShader(pair[0]);
      gl.shaderSource(sh, SF_HEAD + pair[1]); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { var log = gl.getShaderInfoLog(sh); gl.deleteShader(sh); throw new Error('Starfield shader: ' + log); }
      gl.attachShader(p, sh); shaders.push(sh);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Starfield link: ' + gl.getProgramInfoLog(p));
    shaders.forEach(function (s) { gl.deleteShader(s); });
    var u = {};
    return { p: p, u: function (n) { return n in u ? u[n] : (u[n] = gl.getUniformLocation(p, n)); } };
  }
  var SF_STAR_VS = [
    'layout(location=0) in vec4 a;   // near: xyz position + temperature. far: direction + temperature',
    'layout(location=1) in float lum;',
    'uniform mat3 cam,prevCam;uniform vec2 res;uniform float trav,dTrav,isFar;uniform vec3 uWarm,uCool;',
    'out vec2 P;flat out vec2 A,B;flat out vec3 col;flat out float sig,spike,reach;',
    'const float D=14.;',
    'void main(){',
    '  float f=res.y*.95;vec3 p,q;float z=1.,fade=1.;',
    '  if(isFar>.5){p=cam*a.xyz;q=prevCam*a.xyz;}',
    '  else{',
    '    z=mod(a.z-trav,D)+.06;',
    '    p=cam*vec3(a.xy,z);',
    '    q=prevCam*vec3(a.xy,z+dTrav);',
    '    fade=smoothstep(D,D*.55,z)*smoothstep(.06,.5,z);',
    '  }',
    '  if(p.z<.05||q.z<.05){gl_Position=vec4(2,2,2,1);return;}',
    '  A=q.xy/q.z*f+res*.5;B=p.xy/q.z*f+res*.5;',
    '  float I=isFar>.5?lum:lum/(z*z+.35);',
    '  float px=res.y/2160.;',
    /* A star is a point, whatever its brightness: the core stays sub-pixel and only the very
       brightest gain a fraction of a pixel. Energy never inflates the disc, so no orbs. */
    '  float bs=min(1.,sqrt(max(I,0.)*.02));',
    '  sig=max(.56,px*(.70+.20*bs));',
    '  float area=min(1.,pow(max(px,.5)*1.12/sig,2.)+.22*bs);',
    '  float len=length(B-A);',
    '  I*=fade*area/(1.+len/(sig*3.2));',
    /* diffraction spikes belong to a handful of first-magnitude stars (near-star I peaks around 4-8
       at cruise pace / default brightness); the output amplitude is bounded to ~5 whatever I is */
    '  float spk=smoothstep(3.2,7.5,I)*(1.-isFar);',
    '  spike=spk*5./max(I,3.2);',
    '  col=mix(vec3(1.),a.w<.5?uWarm:uCool,abs(a.w-.5)*.9)*I;',
    '  float R=sig*3.6+spk*(34.*px+10.);',
    '  reach=R;',
    '  vec2 d=len>1e-4?(B-A)/len:vec2(1,0),n=vec2(-d.y,d.x);',
    '  vec2 c=vec2((gl_VertexID&1)==0?-1.:1.,gl_VertexID<2?-1.:1.);',
    '  P=(c.x<0.?A-d*R:B+d*R)+n*c.y*R;',
    '  if(I<.002){gl_Position=vec4(2,2,2,1);return;}',
    '  gl_Position=vec4(P/res*2.-1.,0,1);',
    '}'
  ].join('\n');
  var SF_STAR_FS = [
    'in vec2 P;flat in vec2 A,B;flat in vec3 col;flat in float sig,spike,reach;out vec4 o;',
    'uniform vec2 res;',
    'void main(){',
    '  vec2 ab=B-A,ap=P-A;float h=clamp(dot(ap,ab)/max(dot(ab,ab),1e-4),0.,1.);',
    '  float d=length(ap-ab*h);',
    '  float e=exp(-d*d/(sig*sig*1.25));',
    /* hair-thin four-point diffraction cross, a soft blurred halo of a few pixels, nothing more */
    '  if(spike>0.){vec2 r=P-B;float px=res.y/2160.;',
    '    float w=.40*px+.20;',
    '    float arms=exp(-abs(r.y)/w)*exp(-abs(r.x)/(18.*px+1.2))+exp(-abs(r.x)/w)*exp(-abs(r.y)/(18.*px+1.2));',
    '    float halo=.028/(1.+dot(r,r)/(4.2*px+.5));',
    '    e+=(arms*.24+halo)*spike*smoothstep(reach,reach*.32,length(r));}',
    '  o=vec4(col*e,1.);',
    '}'
  ].join('\n');
  var SF_FULL_VS = '#version 300 es\nout vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0,1);}';
  /* finish: filmic rolloff, gamma, true-black gate, fine dither. No bloom, no fog. */
  var SF_COMP_FS = 'uniform sampler2D s;uniform float fade,gain,uNb;void main(){' +
    'vec3 c=texture(s,uv).rgb;c=1.-exp(-c*1.8*gain);c=pow(c,vec3(1./2.2))*fade;' +
    'float m=max(c.r,max(c.g,c.b));c*=smoothstep(2.5/255.,9./255.,m);' +
    'float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5;' +
    // Non-black brightness: applied after the true-black gate, so gated black stays 0 at any setting
    'c=clamp((c+(m>9./255.?n/255.:0.))*uNb,0.,1.);o=vec4(c,1);}';

  /* Deterministic star data: same generator and same seed as the studies, with a sin-free lattice
     hash so building the 100k-star sky packs stays quick on scene change. */
  function sfHash(i, j, k) {
    var n = (Math.imul(i | 0, 374761393) + Math.imul(j | 0, 668265263) + Math.imul(k | 0, 1274126177)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  function sfNoise(x, y, z) {
    var i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    var u = x - i, v = y - j, w = z - k; u *= u * (3 - 2 * u); v *= v * (3 - 2 * v); w *= w * (3 - 2 * w);
    var a = sfHash(i, j, k), b = sfHash(i + 1, j, k), c = sfHash(i, j + 1, k), d = sfHash(i + 1, j + 1, k);
    var e = sfHash(i, j, k + 1), f = sfHash(i + 1, j, k + 1), g = sfHash(i, j + 1, k + 1), q = sfHash(i + 1, j + 1, k + 1);
    var x0 = a + (b - a) * u, x1 = c + (d - c) * u, x2 = e + (f - e) * u, x3 = g + (q - g) * u;
    var y0 = x0 + (x1 - x0) * v, y1 = x2 + (x3 - x2) * v;
    return y0 + (y1 - y0) * w;
  }
  function sfFbm(x, y, z) { return sfNoise(x, y, z) * .55 + sfNoise(x * 2.1, y * 2.1, z * 2.1) * .3 + sfNoise(x * 4.3, y * 4.3, z * 4.3) * .15; }
  function sfBuildData(cfg) {
    if (cfg._data) return cfg._data;
    var seed = 7, rnd = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    var gauss = function () { return Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.283185 * rnd()); };
    var mag = function (base, max) { return Math.min(max, base * Math.pow(rnd() + 1e-5, -.85)); };
    var near = [], far = [], i;
    for (i = 0; i < cfg.nearCount; i++) near.push((rnd() - .5) * cfg.nearSpread, (rnd() - .5) * cfg.nearSpread, rnd() * 14, rnd(), mag(cfg.nearMag[0], cfg.nearMag[1]));
    // whole sky, sparse
    for (i = 0; i < cfg.skyCount; i++) {
      var sz = rnd() * 2 - 1, sa = rnd() * 6.283185, sr = Math.sqrt(1 - sz * sz);
      far.push(sr * Math.cos(sa), sr * Math.sin(sa), sz, rnd(), mag(cfg.skyMag[0], cfg.skyMag[1]));
    }
    // galactic band, carved by dust lanes (structure made of stars only, never a fog)
    var th = .46, ct = Math.cos(th), st = Math.sin(th);
    for (var n = 0; n < cfg.bandCount;) {
      var l = rnd() * 6.283185, b = gauss() * (.075 + .05 * sfNoise(l * 2, 3, 1));
      var x = Math.cos(b) * Math.sin(l), y = Math.sin(b), z = Math.cos(b) * Math.cos(l);
      var dust = sfFbm(x * 7 + 11, y * 19 + 5, z * 7) - .5 + .22 * Math.exp(-b * b / .0009);
      var clump = sfFbm(x * 4, y * 9, z * 4);
      if (rnd() < Math.min(.96, Math.max(0, dust * 5)) || rnd() > .25 + clump * clump * 1.6) continue;
      far.push(x * ct - y * st, x * st + y * ct, z, rnd() * .7, mag(cfg.bandMag[0], cfg.bandMag[1])); n++;
    }
    cfg._data = { near: new Float32Array(near), far: new Float32Array(far) };
    return cfg._data;
  }
  /* column-major roll * pitch * yaw */
  function sfCam(yaw, pit, rol) {
    var cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pit), sp = Math.sin(pit), cr = Math.cos(rol), sr = Math.sin(rol);
    return [cr * cy - sr * sp * sy, sr * cy + cr * sp * sy, -cp * sy, -sr * cp, cr * cp, sp, cr * sy + sr * sp * cy, sr * sy - cr * sp * cy, cp * cy];
  }
  function sfCamSway(t) {
    return sfCam(.07 * Math.sin(t * .047) + .025 * Math.sin(t * .113), .045 * Math.sin(t * .039 + 1.3), .06 * Math.sin(t * .029));
  }
  function sfCamRoll(t) {
    return sfCam(.16 * Math.sin(t * .021) + .05 * Math.sin(t * .057), .09 * Math.sin(t * .017 + 1.3), t * .004 + .12 * Math.sin(t * .029));
  }

  var SF_CONFIGS = {
    starfield: {
      nearCount: 52000, nearSpread: 18, nearMag: [.42, 110], skyCount: 2600, skyMag: [.012, .5], bandCount: 9000, bandMag: [.004, .1],
      paces: { cruise: .9, fast: 2.2, warp: 5.5 }, paceDef: 'cruise', cam: sfCamSway, dTravK: function (s) { return 1.2 + s * .7; }
    },
    'deep-sky': {
      nearCount: 42000, nearSpread: 22, nearMag: [.24, 90], skyCount: 14000, skyMag: [.034, 3.5], bandCount: 90000, bandMag: [.016, 1.1],
      paces: { drift: .10, cruise: .55, surge: 2.2 }, paceDef: 'drift', cam: sfCamRoll, dTravK: function (s) { return 2 + s * 2.5; }
    }
  };

  function makeStarflight(cfg) {
    function Starflight(env) {
      FX.Scene.call(this, env);
      this.gl = env.gl; this.canvas = env.canvas; this.lost = false; this.ready = false;
      this.time = 20; this.fade = 0; this.trav = 0; this.speed = cfg.paces[cfg.paceDef]; this.W = 0; this.H = 0; this.hdr = null;
      this.near = null; this.far = null; this.star = null; this.comp = null;
      var self = this;
      bindContext(this.canvas, this, function () { self.initGL(); });
      this.initGL();
    }
    Starflight.prototype = Object.create(FX.Scene.prototype); Starflight.prototype.constructor = Starflight;
    Starflight.prototype._upload = function (arr) {
      var gl = this.gl, vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      var buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 20, 0); gl.vertexAttribDivisor(0, 1);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 16); gl.vertexAttribDivisor(1, 1);
      gl.bindVertexArray(null);
      return { vao: vao, buf: buf, n: arr.length / 5 };
    };
    Starflight.prototype.initGL = function () {
      var gl = this.gl;
      this.star = mkProgRaw(gl, SF_STAR_VS, SF_STAR_FS);
      this.comp = mkProg(gl, SF_COMP_FS, SF_FULL_VS);
      var data = sfBuildData(cfg);
      this.near = this._upload(data.near); this.far = this._upload(data.far);
      this.hdr = null;
    };
    Starflight.prototype.dispose = function () {
      unbindContext(this); this.ready = false;
      var gl = this.gl; if (!gl) return;
      try {
        [this.near, this.far].forEach(function (s) { if (s) { gl.deleteVertexArray(s.vao); gl.deleteBuffer(s.buf); } });
        delTarget(gl, this.hdr);
        if (this.star) gl.deleteProgram(this.star.p);
        if (this.comp) gl.deleteProgram(this.comp.p);
      } catch (e) { }
      this.near = this.far = this.hdr = null; this.star = this.comp = null;
    };
    Starflight.prototype.resize = function () {
      if (this.lost || !this.gl) return;
      var W = this.canvas.width, H = this.canvas.height; if (!W || !H) return;
      if (this.ready && W === this.W && H === this.H) return;
      this.W = W; this.H = H;
      delTarget(this.gl, this.hdr);
      this.hdr = mkTarget(this.gl, W, H);
      this.ready = true;
    };
    Starflight.prototype.render = function (ctx, t, dt) {
      if (this.lost || !this.ready || !this.hdr) return;
      var gl = this.gl, p = this.params, e = this.palette.extra, W = this.W, H = this.H;
      var mul = p.speed || 1, gain = p.glow || 1;
      dt = Math.min(dt, 0.1);
      this.time += dt * mul;
      var pace = (p.pace !== undefined && cfg.paces[p.pace] !== undefined) ? cfg.paces[p.pace] : cfg.paces[cfg.paceDef];
      var targetSpeed = pace * mul;
      this.speed += (targetSpeed - this.speed) * (1 - Math.exp(-dt * .7));
      this.trav = (this.trav + this.speed * dt) % 14;
      this.fade = Math.min(1, this.fade + dt * .5);
      var shutter = 1 / 90;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.hdr.f); gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.star.p);
      gl.uniformMatrix3fv(this.star.u('cam'), false, cfg.cam(this.time));
      gl.uniformMatrix3fv(this.star.u('prevCam'), false, cfg.cam(this.time - shutter));
      gl.uniform2f(this.star.u('res'), W, H);
      gl.uniform1f(this.star.u('trav'), this.trav);
      gl.uniform1f(this.star.u('dTrav'), this.speed * shutter * cfg.dTravK(this.speed));
      gl.uniform3fv(this.star.u('uWarm'), e.warm); gl.uniform3fv(this.star.u('uCool'), e.cool);
      gl.uniform1f(this.star.u('isFar'), 1); gl.bindVertexArray(this.far.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.far.n);
      gl.uniform1f(this.star.u('isFar'), 0); gl.bindVertexArray(this.near.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.near.n);
      gl.disable(gl.BLEND); gl.bindVertexArray(null);
      gl.useProgram(this.comp.p); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.hdr.t); gl.uniform1i(this.comp.u('s'), 0);
      gl.uniform1f(this.comp.u('fade'), this.fade); gl.uniform1f(this.comp.u('gain'), gain);
    gl.uniform1f(this.comp.u('uNb'), (FX.tuning && FX.tuning.nonBlack) || 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    return Starflight;
  }
  var StarfieldScene = makeStarflight(SF_CONFIGS.starfield);
  var DeepSkyScene = makeStarflight(SF_CONFIGS['deep-sky']);


  /* ------------------------------------------------------------------ */
  /* CONTOURS — fine-line topographic waves on pure black                */
  /* ------------------------------------------------------------------ */
  /* A slowly flowing height field (warped fbm + ridge + swell) drawn only as its iso-lines.
     Line width is derived with fwidth() so every contour is antialiased and one resolution-
     independent weight; line brightness rises toward the crests. Nothing but lines: black stays
     black. Own Finish adds a faint glow near the bright crests. */
  var CONT_FS = 'uniform float t;uniform vec2 res;uniform vec3 uA,uB,uC;uniform float uLevels;' +
    'float h21(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}' +
    'float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);float a=h21(i),b=h21(i+vec2(1.,0.)),c=h21(i+vec2(0.,1.)),d=h21(i+vec2(1.,1.));return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);}' +
    'float fbm4(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p+5.7;a*=.5;}return s/.9375;}' +
    'float height(vec2 p,float t){' +
    'vec2 q=p*1.25+vec2(t*.022,-t*.017);' +
    'float w=fbm4(q+fbm4(q*.72+4.1)*.75-1.2);' +
    'float ridge=1.-abs(2.*w-1.);' +
    'float swell=.5+.5*sin(p.y*5.2+w*5.8+t*.33);' +
    'return clamp(w*.78+ridge*.26+swell*.10,0.,1.2);}' +
    'void main(){vec2 p=(gl_FragCoord.xy-.5*res)/res.y;' +
    'float a=t*.012;float ca=cos(a),sa=sin(a);vec2 q=vec2(ca*p.x-sa*p.y,sa*p.x+ca*p.y)+vec2(.4,.15);' +
    'float H=height(q,t);' +
    'float f=H*uLevels;float fw=max(fwidth(f),1e-4);float d=abs(fract(f+.5)-.5)/fw;' +
    'float W=1.25*(res.y/1080.);float line=1.-smoothstep(W*.3,W,d);' +
    'float crest=smoothstep(.30,.95,H);' +
    'vec3 c=mix(uA,uB,smoothstep(.25,.85,H));c=mix(c,uC,smoothstep(.72,.98,H)*.85);' +
    'float shade=(.2+.8*crest);' +
    'o=vec4(c*line*shade*1.4,1.);}';

  function ContourScene(env) {
    FX.Scene.call(this, env);
    this.gl = env.gl; this.canvas = env.canvas; this.lost = false; this.ready = false; this.time = 0; this.fade = 0;
    var self = this;
    bindContext(this.canvas, this, function () { self.initGL(); });
    this.initGL();
  }
  ContourScene.prototype = Object.create(FX.Scene.prototype); ContourScene.prototype.constructor = ContourScene;
  ContourScene.prototype.initGL = function () { this.prog = mkProg(this.gl, CONT_FS); this.finish = new Finish(this.gl); };
  ContourScene.prototype.dispose = function () { unbindContext(this); this.ready = false; if (this.finish) { this.finish.dispose(); this.finish = null; } delProgs(this.gl, [this.prog]); };
  ContourScene.prototype.resize = function () {
    if (this.lost || !this.gl) return;
    var W = this.canvas.width, H = this.canvas.height; if (!W || !H) return;
    if (this.ready && W === this.W && H === this.H) return;
    this.W = W; this.H = H; this.finish.resize(W, H); this.ready = true;
  };
  ContourScene.prototype.render = function (ctx, t, dt) {
    if (this.lost || !this.ready) return;
    var gl = this.gl, p = this.params, e = this.palette.extra, W = this.W, H = this.H;
    var speed = p.speed || 1, glow = p.glow || 1;
    var levels = p.lines === 'sparse' ? 18 : (p.lines === 'dense' ? 46 : 30);
    dt = Math.min(dt, 0.1); this.time += dt * speed; this.fade = Math.min(1, this.fade + dt * 2.2);
    useProg(gl, this.prog, this.finish.hdr, W, H, {}, { t: this.time, res: [W, H], uA: e.a, uB: e.b, uC: e.c, uLevels: levels });
    drawTri(gl);
    this.finish.render({ lookGlow: .5, lookExpo: 1.08, glow: glow, fade: this.fade, seed: (this.time * 60) % 97, hole: 0, time: this.time, drift: 0 });
  };

  /* ------------------------------------------------------------------ */
  /* MURMURATION — a flock of light points wheeling around a drifting roost */
  /* ------------------------------------------------------------------ */
  /* 3,600 additive Gaussian dots. Their paths are closed-form: each bird has a phase, a radius
     and an angular speed around a roost that itself wanders slowly, with a shared ripple so the
     flock folds like starlings rather than turning as a rigid disc. Positions are written to one
     instance buffer per frame; the dots are drawn in HDR and finished by Finish. */
  var MURM_N = 5400;
  var MURM_VS = 'layout(location=0) in vec4 a;' +
    'uniform vec2 res;uniform vec3 uA,uB;' +
    'out vec2 q;out vec3 col;' +
    'void main(){vec2 c=vec2((gl_VertexID&1)==0?-1.:1.,(gl_VertexID&2)==0?-1.:1.);' +
    'float px=res.y/1080.;float r=(1.0+1.55*a.z)*px;' +
    'vec2 P=a.xy*res.y+res*.5+c*r;' +
    'gl_Position=vec4(P/res*2.-1.,0.,1.);q=c;' +
    'col=mix(uA,uB,fract(a.w*7.31))*(.42+a.z*.95);}';
  var MURM_FS = 'in vec2 q;in vec3 col;out vec4 o;' +
    'void main(){float d2=dot(q,q);float e=exp(-d2*5.5)*(1.-smoothstep(.72,1.,sqrt(d2)));o=vec4(col*e,1.);}';

  function MurmScene(env) {
    FX.Scene.call(this, env);
    this.gl = env.gl; this.canvas = env.canvas; this.lost = false; this.ready = false; this.time = 0; this.fade = 0;
    this.buf = new Float32Array(MURM_N * 4); this.st = null;
    var self = this;
    bindContext(this.canvas, this, function () { self.initGL(); });
    this.initGL();
  }
  MurmScene.prototype = Object.create(FX.Scene.prototype); MurmScene.prototype.constructor = MurmScene;
  MurmScene.prototype.initGL = function () {
    var gl = this.gl;
    this.prog = mkProgRaw(gl, MURM_VS, MURM_FS);
    this.finish = new Finish(gl);
    if (!this.st) {
      var s = { ph: new Float32Array(MURM_N), rad: new Float32Array(MURM_N), w: new Float32Array(MURM_N), lum: new Float32Array(MURM_N), seed: new Float32Array(MURM_N) };
      var rnd = FX.util.mulberry32(20261223);
      for (var i = 0; i < MURM_N; i++) {
        s.ph[i] = rnd() * 6.283185;
        s.rad[i] = .07 + .34 * Math.pow(rnd(), 1.35);
        s.w[i] = .36 + .20 * (rnd() - .5) + .10 * Math.sin(s.ph[i] * 2.0);
        s.lum[i] = Math.min(1.7, .05 * Math.pow(rnd() + 1e-4, -.85));
        s.seed[i] = rnd();
      }
      this.st = s;
    }
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
    this.vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferData(gl.ARRAY_BUFFER, this.buf, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0); gl.vertexAttribDivisor(0, 1);
    gl.bindVertexArray(null);
  };
  MurmScene.prototype.dispose = function () {
    unbindContext(this); this.ready = false;
    var gl = this.gl; if (!gl) return;
    try { if (this.vao) gl.deleteVertexArray(this.vao); if (this.vbo) gl.deleteBuffer(this.vbo); delTarget(gl, this.hdr); if (this.prog) gl.deleteProgram(this.prog.p); if (this.finish) { this.finish.dispose(); this.finish = null; } } catch (e) { }
    this.vao = null; this.vbo = null; this.hdr = null; this.prog = null;
  };
  MurmScene.prototype.resize = function () {
    if (this.lost || !this.gl) return;
    var W = this.canvas.width, H = this.canvas.height; if (!W || !H) return;
    if (this.ready && W === this.W && H === this.H) return;
    this.W = W; this.H = H; this.finish.resize(W, H); this.ready = true;
  };
  MurmScene.prototype.render = function (ctx, t, dt) {
    if (this.lost || !this.ready || !this.st) return;
    var gl = this.gl, p = this.params, e = this.palette.extra, W = this.W, H = this.H, st = this.st, buf = this.buf;
    var speed = p.speed || 1, glow = p.glow || 1;
    dt = Math.min(dt, 0.1); this.time += dt * speed; this.fade = Math.min(1, this.fade + dt * 1.6);
    var T = this.time;
    var ax = .17 * Math.cos(T * .13) + .04 * Math.cos(T * .31), ay = .07 * Math.sin(T * .17 + 1.0);
    var asp = W / H;
    for (var i = 0; i < MURM_N; i++) {
      var ph = st.ph[i], w = st.w[i], r = st.rad[i];
      var th = ph + T * w + .38 * Math.sin(T * .7 + ph * 3.0);
      var rr = r * (1 + .24 * Math.sin(th * 2.0 + T * .55 + ph * 2.0));
      var x = ax + Math.cos(th) * rr * 1.35 + .028 * Math.sin(th * 5.0 + T * 1.1 + ph);
      var y = ay + Math.sin(th) * rr * .80 + .024 * Math.cos(th * 4.0 - T * .9 + ph);
      var o = i * 4;
      buf[o] = x; buf[o + 1] = y; buf[o + 2] = st.lum[i]; buf[o + 3] = st.seed[i];
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.finish.hdr.f); gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.prog.p);
    gl.uniform2f(this.prog.u('res'), W, H);
    gl.uniform3fv(this.prog.u('uA'), e.a); gl.uniform3fv(this.prog.u('uB'), e.b);
    gl.bindVertexArray(this.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, MURM_N);
    gl.disable(gl.BLEND); gl.bindVertexArray(null);
    this.finish.render({ lookGlow: .5, lookExpo: 1.1, glow: glow, fade: this.fade, seed: (T * 60) % 97, hole: 0, time: T, drift: 0 });
  };

  /* ------------------------------------------------------------------ */
  /* Metadata & registration                                             */
  /* ------------------------------------------------------------------ */
  function pal(id, name, colors, extra) { return { id: id, name: name, colors: colors, extra: extra || {} }; }
  var BASE_PARAMS = [
    { key: 'speed', label: 'Motion speed', type: 'range', min: 0.25, max: 2.5, step: 0.05, def: 1, unit: '×' },
    { key: 'glow', label: 'Glow', type: 'range', min: 0.4, max: 1.6, step: 0.05, def: 1, unit: '×' },
    { key: 'palette', label: 'Palette', type: 'palette', def: null }
  ];
  function params() { return BASE_PARAMS.map(function (p) { return JSON.parse(JSON.stringify(p)); }); }

  FX.addEffect({
    id: 'ink', name: 'Ink', category: 'Abstract', group: 'Abstract', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'Coloured ink swirling in water.',
    description: 'A real fluid simulation. Ink is released into dark water and curls, folds and mixes on its own.',
    palettes: [
      pal('tide', 'Tide', ['#0D8FC4', '#D91A5C', '#F27A1A', '#3A2BDB'], { ink: [[.02, .55, .75], [.85, .06, .32], [.95, .48, .06], [.22, .12, .85]] }),
      pal('ember', 'Ember', ['#F5400D', '#D90A2E', '#8C1480', '#FAB82E'], { ink: [[.95, .25, .05], [.85, .04, .18], [.55, .08, .5], [.98, .72, .18]] }),
      pal('aurora', 'Aurora', ['#08B38C', '#0D73E6', '#8033E6', '#E6338C'], { ink: [[.03, .7, .55], [.05, .45, .9], [.5, .2, .9], [.9, .2, .55]] }),
      pal('glacier', 'Glacier', ['#D1F2FF', '#59B3FF', '#3359F2', '#8C73FF'], { ink: [[.82, .95, 1], [.35, .7, 1], [.2, .35, .95], [.55, .45, 1]] }),
      pal('sakura', 'Sakura', ['#FF8FC7', '#F25C9E', '#9C7BFF', '#FFD1E8'], { ink: [[1, .45, .72], [.95, .28, .58], [.55, .42, 1], [1, .78, .88]] }),
      pal('amber', 'Amber', ['#FFB04D', '#E0472E', '#F2E6C8', '#8C5A33'], { ink: [[1, .62, .22], [.80, .20, .10], [.95, .90, .74], [.45, .28, .14]] })
    ],
    params: params()
  }, InkScene);

  FX.addEffect({
    id: 'silk', name: 'Silk', category: 'Abstract', group: 'Abstract', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'Two ribbons woven from fine threads of light.',
    description: 'Two twisting ribbons, each made of hundreds of hairline threads, drift and turn across the screen.',
    palettes: [
      pal('chroma', 'Chroma', ['#0A4DFF', '#00D9B8', '#BF0A8C', '#FF6B14'], { a0: [.03, .30, 1], a1: [0, .85, .72], b0: [.75, .04, .55], b1: [1, .42, .08] }),
      pal('solstice', 'Solstice', ['#FF5226', '#FFC759', '#8C1FE6', '#FF59B8'], { a0: [1, .32, .15], a1: [1, .78, .35], b0: [.55, .12, .9], b1: [1, .35, .72] }),
      pal('aurora', 'Aurora', ['#0D8CF2', '#1AFFB3', '#8C33F2', '#FF4DCC'], { a0: [.05, .55, .95], a1: [.1, 1, .7], b0: [.55, .2, .95], b1: [1, .3, .8] }),
      pal('ion', 'Ion', ['#3359FF', '#8CF2FF', '#FF3380', '#FFBF59'], { a0: [.2, .35, 1], a1: [.55, .95, 1], b0: [1, .2, .5], b1: [1, .75, .35] }),
      pal('rose', 'Rose', ['#FF5C9E', '#FFB3D1', '#8C5CFF', '#E6D9FF'], { a0: [1, .3, .55], a1: [1, .72, .84], b0: [.5, .35, 1], b1: [.82, .78, 1] }),
      pal('jade', 'Jade', ['#19C79C', '#B3FFE6', '#F2C94D', '#FF9A3D'], { a0: [.08, .75, .6], a1: [.62, 1, .88], b0: [1, .76, .25], b1: [1, .56, .2] })
    ],
    params: params()
  }, SilkScene);

  FX.addEffect({
    id: 'obsidian', name: 'Obsidian', category: 'Abstract', group: 'Abstract', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'Liquid black glass that merges and splits.',
    description: 'Glossy black blobs drift, merge and split, reflecting thin strips of coloured studio light.',
    palettes: [
      pal('studio', 'Studio', ['#FFF4E6', '#1461FF', '#FF2957', '#FF8C26'], { film: 0, lights: [[1, .96, .9], [.08, .38, 1], [1, .16, .34], [1, .55, .15]] }),
      pal('ember', 'Ember', ['#FFE0B3', '#FF4D2E', '#FF2E73', '#FFB347'], { film: .12, lights: [[1, .82, .6], [1, .2, .1], [1, .12, .45], [1, .65, .2]] }),
      pal('glacier', 'Glacier', ['#E6F6FF', '#33B8FF', '#5C8CFF', '#A08CFF'], { film: .45, lights: [[.85, .95, 1], [.1, .65, 1], [.2, .35, 1], [.55, .45, 1]] }),
      pal('ultraviolet', 'Ultraviolet', ['#CDB3FF', '#FF66FF', '#33D9FF', '#F2F2FF'], { film: .7, lights: [[.65, .4, 1], [.95, .2, 1], [.1, .8, 1], [.9, .9, 1]] }),
      pal('amber', 'Amber', ['#FFE6C4', '#FF9A3D', '#FFD166', '#FF6B3D'], { film: .06, lights: [[1, .9, .78], [1, .6, .24], [1, .82, .4], [1, .42, .24]] }),
      pal('mint', 'Mint', ['#D9FFF0', '#33E6B0', '#8CF2D9', '#4DA6FF'], { film: .3, lights: [[.85, 1, .94], [.2, .9, .69], [.55, .95, .85], [.3, .65, 1]] })
    ],
    params: params()
  }, ObsidianScene);

  /* Starflight palettes: white stars with a restrained warm/cool tint split. */
  var SF_PALETTES = [
    pal('classic', 'True White', ['#FFFFFF', '#FFD1A3', '#B3D1FF', '#FFFFFF'], { warm: [1, .82, .64], cool: [.70, .82, 1] }),
    pal('ice', 'Ice Blue', ['#EAF6FF', '#9FD4FF', '#6FA8FF', '#FFFFFF'], { warm: [.82, .92, 1], cool: [.50, .72, 1] }),
    pal('ember', 'Ember', ['#FFF4E6', '#FFC48F', '#FF9E6B', '#FFE9D2'], { warm: [1, .72, .46], cool: [1, .88, .78] }),
    pal('rose', 'Rose', ['#FFF0F4', '#FFB8CC', '#C9B8FF', '#FFFFFF'], { warm: [1, .78, .84], cool: [.80, .76, 1] }),
    pal('gold', 'Gold', ['#FFE9C4', '#FFC86B', '#FFE9B3', '#FFF6E0'], { warm: [1, .80, .46], cool: [1, .90, .70] }),
    pal('violet', 'Violet', ['#F2E9FF', '#C9A6FF', '#8FA6FF', '#FFFFFF'], { warm: [.88, .78, 1], cool: [.62, .68, 1] })
  ];
  function sfParams(def, label, options) {
    return [
      { key: 'speed', label: 'Motion speed', type: 'range', min: 0.25, max: 2.5, step: 0.05, def: 1, unit: 'x' },
      { key: 'glow', label: 'Star brightness', type: 'range', min: 0.5, max: 1.6, step: 0.05, def: 1, unit: 'x' },
      { key: 'pace', label: label, type: 'select', def: def, options: options },
      { key: 'palette', label: 'Palette', type: 'palette', def: null }
    ];
  }

  FX.addEffect({
    id: 'starfield', name: 'Starfield', category: 'Space', group: 'Space', engine: 'webgl2', ownsBackground: true, ownFinish: true, nativeRes: true, badge: '',
    tagline: 'Flying forward through a field of stars.',
    description: 'Tens of thousands of stars stream past as you fly forward. Choose a slow drift or a fast cruise.',
    palettes: SF_PALETTES,
    params: sfParams('cruise', 'Flight pace', [
      { value: 'cruise', label: 'Cruise - steady flight' },
      { value: 'fast', label: 'Fast - quicker passage' },
      { value: 'warp', label: 'Warp - long light streaks' }
    ])
  }, StarfieldScene);

  FX.addEffect({
    id: 'deep-sky', name: 'Deep Sky', category: 'Space', group: 'Space', engine: 'webgl2', ownsBackground: true, ownFinish: true, nativeRes: true, badge: '',
    tagline: 'A still night sky with the Milky Way.',
    description: 'A slowly turning sky full of faint stars, with the band of the Milky Way and its dark dust lanes.',
    palettes: SF_PALETTES,
    params: sfParams('drift', 'Cruise pace', [
      { value: 'drift', label: 'Drift - barely moving' },
      { value: 'cruise', label: 'Cruise - gentle float' },
      { value: 'surge', label: 'Surge - fast glide' }
    ])
  }, DeepSkyScene);

  FX.addEffect({
    id: 'contours', name: 'Contours', category: 'Abstract', group: 'Abstract', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'Moving topographic lines.',
    description: 'A slowly changing landscape drawn only as fine contour lines, like a moving map.',
    palettes: [
      pal('abyss', 'Abyss', ['#3FA8FF', '#7FF0FF', '#DFFBFF', '#FFFFFF'], { a: [.10, .45, 1.0], b: [.35, .95, 1.0], c: [.85, 1, 1] }),
      pal('amber', 'Amber', ['#FF7A2E', '#FFC266', '#FFE9C2', '#FFFFFF'], { a: [1, .35, .08], b: [1, .75, .30], c: [1, .95, .8] }),
      pal('blossom', 'Blossom', ['#E63A8C', '#FF9AC2', '#FFEBF3', '#FFFFFF'], { a: [.9, .15, .5], b: [1, .55, .75], c: [1, .92, .96] }),
      pal('mono', 'Mono', ['#8C96AA', '#D9E0F0', '#FFFFFF', '#FFFFFF'], { a: [.45, .5, .6], b: [.85, .9, 1], c: [1, 1, 1] }),
      pal('gold', 'Gold', ['#FF9A2E', '#FFD27A', '#FFF7DE', '#FFFFFF'], { a: [1, .56, .12], b: [1, .84, .44], c: [1, .97, .87] }),
      pal('violet', 'Violet', ['#8C5CFF', '#D1B3FF', '#F2E9FF', '#FFFFFF'], { a: [.42, .28, 1], b: [.74, .58, 1], c: [.94, .9, 1] })
    ],
    params: [
      { key: 'speed', label: 'Motion speed', type: 'range', min: 0.25, max: 2.5, step: 0.05, def: 1, unit: 'x' },
      { key: 'glow', label: 'Glow', type: 'range', min: 0.5, max: 1.6, step: 0.05, def: 1, unit: 'x' },
      { key: 'lines', label: 'Line density', type: 'select', def: 'medium', options: [
        { value: 'sparse', label: 'Sparse' }, { value: 'medium', label: 'Medium' }, { value: 'dense', label: 'Dense' }
      ] },
      { key: 'palette', label: 'Palette', type: 'palette', def: null }
    ]
  }, ContourScene);

  FX.addEffect({
    id: 'murmuration', name: 'Murmuration', category: 'Nature', group: 'Nature', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'A flock of starlings wheeling at dusk.',
    description: 'Thousands of points of light move as one flock, turning and folding around a slowly drifting centre.',
    palettes: [
      pal('dusk', 'Dusk', ['#FFE2B8', '#FFB870', '#8FA8FF', '#FFFFFF'], { a: [1, .82, .60], b: [.62, .74, 1] }),
      pal('silver', 'Silver', ['#FFFFFF', '#D5DCEA', '#9AA6C0', '#FFFFFF'], { a: [1, .98, .95], b: [.72, .78, .9] }),
      pal('ember', 'Ember', ['#FFB070', '#FF5A3A', '#FFD27A', '#FFF0DC'], { a: [1, .58, .3], b: [1, .82, .45] }),
      pal('cyan', 'Cyan', ['#DFF9FF', '#7FE6FF', '#5A8CFF', '#FFFFFF'], { a: [.75, .95, 1], b: [.35, .55, 1] }),
      pal('gold', 'Gold', ['#FFD9A0', '#FFA24D', '#FFE9B3', '#FFFFFF'], { a: [1, .78, .42], b: [1, .92, .62] }),
      pal('violet', 'Violet', ['#E6D9FF', '#A673FF', '#F2A6E6', '#FFFFFF'], { a: [.86, .76, 1], b: [.68, .32, 1] })
    ],
    params: params()
  }, MurmScene);



  /* ================================================================== */
  /* Shader scenes built on a shared single-pass helper                 */
  /* ================================================================== */
  /* Generic own-Finish shader scene: fragment shader gets t, res and four palette colours uA..uD. */
  function makeGlowScene(fsSource, look) {
    function GlowScene(env) {
      FX.Scene.call(this, env);
      this.gl = env.gl; this.canvas = env.canvas; this.lost = false; this.ready = false; this.time = 0; this.fade = 0;
      var self = this;
      bindContext(this.canvas, this, function () { self.initGL(); });
      this.initGL();
    }
    GlowScene.prototype = Object.create(FX.Scene.prototype); GlowScene.prototype.constructor = GlowScene;
    GlowScene.prototype.initGL = function () { this.prog = mkProg(this.gl, 'uniform float t;uniform vec2 res;' + fsSource); this.finish = new Finish(this.gl); };
    GlowScene.prototype.dispose = function () { unbindContext(this); this.ready = false; if (this.finish) { this.finish.dispose(); this.finish = null; } delProgs(this.gl, [this.prog]); };
    GlowScene.prototype.resize = function () {
      if (this.lost || !this.gl) return;
      var W = this.canvas.width, H = this.canvas.height; if (!W || !H) return;
      if (this.ready && W === this.W && H === this.H) return;
      this.W = W; this.H = H; this.finish.resize(W, H); this.ready = true;
    };
    GlowScene.prototype.render = function (ctx, t, dt) {
      if (this.lost || !this.ready) return;
      var gl = this.gl, p = this.params, e = this.palette.extra, W = this.W, H = this.H;
      var speed = p.speed || 1, glow = p.glow || 1;
      dt = Math.min(dt, 0.1); this.time += dt * speed; this.fade = Math.min(1, this.fade + dt * 2.0);
      useProg(gl, this.prog, this.finish.hdr, W, H, {}, {
        t: this.time, res: [W, H], uA: e.a, uB: e.b, uC: e.c, uD: e.d || e.c
      });
      drawTri(gl);
      this.finish.render({ lookGlow: look.glow, lookExpo: look.expo, glow: glow, fade: this.fade, seed: (this.time * 60) % 97, hole: 0, time: this.time, drift: 0 });
    };
    return GlowScene;
  }
  /* shared 2D helpers for the shaders below */
  var G_NOISE = 'float h21(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}' +
    'float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);float a=h21(i),b=h21(i+vec2(1.,0.)),c=h21(i+vec2(0.,1.)),d=h21(i+vec2(1.,1.));return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);}' +
    'float fbm4(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p+3.1;a*=.5;}return s/.9375;}';

  /* 1. AURORA — folding curtains of light with fine vertical rays */
  var AURORA_FS = 'uniform vec3 uA,uB,uC;' + G_NOISE +
    'void main(){vec2 p=(gl_FragCoord.xy-.5*res)/res.y;float t0=t*.05;' +
    'float bx=p.x*1.05;' +
    'float base=-.13+.085*sin(bx*1.25+t0*2.0)+.04*sin(bx*2.7-t0*1.3);' +
    'float up=p.y-base;' +
    'float w1=fbm4(vec2(bx*2.1+t0*1.5,t0*.7));' +
    'float fold=bx+(w1-.5)*.30+.035*sin(up*8.+t0*4.+w1*6.);' +
    'float rays=fbm4(vec2(fold*24.0+up*2.2,t0*2.0+up*1.4));' +
    'rays=pow(smoothstep(.2,.82,rays),1.9);' +
    'float low=smoothstep(0.,.025,up);float fall=exp(-max(up,0.)*3.3);' +
    'float topCut=smoothstep(.42,.08,up+(w1-.5)*.11);' +
    'float hem=smoothstep(0.,.007,up)*exp(-max(up,0.)*24.);' +
    'float inten=(low*fall*2.1+hem*2.2)*rays*topCut;' +
    'float band=.45+.55*fbm4(vec2(bx*1.05-t0*1.1,3.7));' +
    'vec3 col=mix(uA,uB,clamp(up*3.2+w1*.3,0.,1.));' +
    'col=mix(col,uC,pow(rays,2.)*.65*exp(-max(up,0.)*2.6));' +
    'o=vec4(col*inten*band*1.9,1.);}';

  /* 2. CRESCENT — a ringed planet lit as a thin crescent, rings sheared and gapped */
  var CRESCENT_FS = 'uniform vec3 uA,uB,uC,uD;' + G_NOISE +
    'void main(){vec2 p=(gl_FragCoord.xy-.5*res)/res.y;' +
    'vec2 c=vec2(.0+.022*sin(t*.031),.0+.014*cos(t*.024));' +
    'vec2 q=p-c;float R=.215;float r=length(q);vec2 dir=q/max(r,1e-5);' +
    /* the sun is almost directly behind the planet: only a thin sliver of the limb catches it */
    'vec3 L=normalize(vec3(-.46,.22,-.86));' +
    'float ta=-.36+.03*sin(t*.02);float ca=cos(ta),sa=sin(ta);' +
    'vec2 qr=vec2(ca*q.x-sa*q.y,sa*q.x+ca*q.y);' +
    'float ry=qr.y/.30;float rr=length(vec2(qr.x,ry));' +
    'float dR=rr-.355;float ad=abs(dR);' +
    'float band=exp(-ad*ad/(2.*.023*.023));' +
    'float gaps=(.18+.82*smoothstep(.003,.011,abs(dR+.013)))*(.12+.88*smoothstep(.0025,.009,abs(dR-.028)))*(.16+.84*smoothstep(.003,.010,abs(dR+.041)));' +
    'float fine=.5+.5*fbm4(vec2(rr*95.,4.2));' +
    'float ring=band*gaps*(.5+.5*fine);' +
    'float front=step(qr.y,0.);' +
    'float inP=smoothstep(R+.003,R-.003,r);' +
    'vec2 uvS=q/R;float z=sqrt(max(0.,1.-dot(uvS,uvS)));vec3 n=vec3(uvS,z);' +
    'float lit=max(dot(n,L),0.);' +
    'float thin=smoothstep(0.,.07,lit);' +
    'float bandN=fbm4(vec2(uvS.y*10.+t*.008,uvS.x*3.2+3.));' +
    'vec3 surf=mix(uA,uB,bandN)*thin*1.7;' +
    'float rim=pow(clamp(1.-z,0.,1.),5.0)*smoothstep(-.35,.5,dot(uvS,normalize(L.xy)));' +
    'surf+=uC*rim*.9;' +
    'float ringLit=.55+.45*clamp(dot(dir.xy,normalize(L.xy))*.9+.4,0.,1.);' +
    'vec3 ringCol=uD*ring*1.7*ringLit;' +
    'float ringFront=ring*front;' +
    'vec3 col=ringCol;' +
    'col=mix(col,surf,inP*(1.-ringFront));' +
    'o=vec4(col,1.);}';

  /* 5. DIPOLE — field lines of a rotating magnetic dipole around a dark sphere */
  var DIPOLE_FS = 'uniform vec3 uA,uB,uC;' +
    'void main(){vec2 p=(gl_FragCoord.xy-.5*res)/res.y;' +
    'float tt=t*.22;float tilt=.62;' +
    'vec3 a=vec3(sin(tilt)*cos(tt),cos(tilt),sin(tilt)*sin(tt));' +
    'vec3 P=vec3(p,0.);float r=length(P);' +
    'float ct=dot(P,a)/max(r,1e-4);float st2=max(0.,1.-ct*ct);' +
    'float Rs=.115;' +
    'float L=r/max(st2,0.006);' +
    'float f=sqrt(clamp(L,.0,48.))*1.55;' +
    'float fw=max(fwidth(f),1e-4);float d=abs(fract(f+.5)-.5)/fw;' +
    'float W=1.15*(res.y/1080.)*max(.55,min(1.25,1.15-.06*(f/1.55)));' +
    'float line=1.-smoothstep(W*.3,W,d);' +
    'float vis=smoothstep(Rs,Rs+.03,r)*exp(-r*1.9)*smoothstep(.004,.035,L);' +
    'float hot=smoothstep(Rs*2.4,Rs*1.02,r);' +
    /* dark sphere: matte body with a soft lit shoulder and a thin glossy rim, plus a small polar cap */
    'float inS=smoothstep(Rs+.002,Rs-.002,r);' +
    'vec2 l2=normalize(vec2(-.5,.72));vec2 dr=p/max(r,1e-5);float facing=dot(dr,l2);' +
    'float rim=exp(-abs(r-Rs)/.0045)*smoothstep(-.3,.85,facing);' +
    'float zS=sqrt(max(0.,1.-(r*r)/(Rs*Rs)));' +
    'float cap=exp(-abs(r-Rs)*110.)*pow(max(0.,abs(dot(normalize(vec3(p/Rs,zS+.0001)),a))),36.)*1.35;' +
    'vec3 lines=mix(uA,uB,hot)*line*vis*1.7;' +
    'lines*=mix(1.,.10,inS);' +
    'vec3 sphere=uC*rim*.8+uC*inS*smoothstep(-.1,.95,facing)*(.012+.032*zS*zS)+uB*cap;' +
    'o=vec4(lines+sphere,1.);}';

  var AuroraScene = makeGlowScene(AURORA_FS, { glow: .5, expo: 1.06 });
  var CrescentScene = makeGlowScene(CRESCENT_FS, { glow: .16, expo: 1.02 });
  var DipoleScene = makeGlowScene(DIPOLE_FS, { glow: .26, expo: 1.05 });


  FX.addEffect({
    id: 'aurora', name: 'Aurora', category: 'Nature', group: 'Nature', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'Northern lights folding across the sky.',
    description: 'A curtain of green light with fine vertical rays, slowly folding and fading into violet.',
    palettes: [
      pal('borealis', 'Borealis', ['#3CF2A0', '#4F8CFF', '#B36BFF', '#DFFFF2'], { a: [.10, .95, .55], b: [.25, .45, 1.0], c: [.75, .35, 1.0] }),
      pal('solar', 'Solar Storm', ['#FF5A7A', '#FFA347', '#FF5AA8', '#FFF0E0'], { a: [1.0, .25, .42], b: [1.0, .62, .22], c: [1.0, .25, .65] }),
      pal('violet', 'Violet Sky', ['#8C5CFF', '#F25CD9', '#7399FF', '#F2E6FF'], { a: [.55, .35, 1.0], b: [.95, .35, .85], c: [.45, .6, 1.0] }),
      pal('emerald', 'Emerald', ['#0FD980', '#8CF259', '#F2FFB3', '#F0FFF4'], { a: [.05, .85, .5], b: [.55, .95, .35], c: [.95, 1.0, .7] }),
      pal('sakura', 'Sakura', ['#FF8FC7', '#FFD1E8', '#9BB7FF', '#FFF0F8'], { a: [1.0, .45, .72], b: [.98, .72, .88], c: [.55, .65, 1.0] }),
      pal('ice', 'Ice', ['#7CF2FF', '#B3D9FF', '#E6FBFF', '#F2FDFF'], { a: [.25, .92, 1.0], b: [.55, .78, 1.0], c: [.9, .97, 1.0] }),
    ],
    params: params()
  }, AuroraScene);

  FX.addEffect({
    id: 'crescent', name: 'Crescent', category: 'Space', group: 'Space', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'A ringed planet lit from behind.',
    description: 'A giant ringed planet against black space. Only a thin crescent of the planet catches the light.',
    palettes: [
      pal('amber', 'Amber', ['#FFB870', '#FFE7B0', '#8FB8FF', '#E8D2A8'], { a: [.85, .36, .12], b: [1.0, .78, .45], c: [.55, .72, 1.0], d: [.95, .82, .66] }),
      pal('ice', 'Ice', ['#6FA8FF', '#BFE6FF', '#8FDBFF', '#C4E6FF'], { a: [.25, .45, .85], b: [.72, .90, 1.0], c: [.5, .75, 1.0], d: [.70, .85, 1.0] }),
      pal('rose', 'Rose', ['#E0667F', '#FFC2CC', '#FF8FA6', '#F2C4D2'], { a: [.8, .25, .4], b: [1.0, .72, .78], c: [1.0, .5, .62], d: [.95, .76, .82] }),
      pal('verdant', 'Verdant', ['#2EAD85', '#B3F2C2', '#7FE6BC', '#C4EBD8'], { a: [.1, .55, .4], b: [.65, .95, .7], c: [.4, .9, .7], d: [.76, .9, .84] }),
      pal('gold', 'Gold', ['#FFC76B', '#FFF0C2', '#FFD27A', '#F2D28C'], { a: [.9, .5, .12], b: [1.0, .86, .55], c: [.95, .7, .3], d: [1.0, .88, .64] }),
      pal('violet', 'Violet', ['#9C7BFF', '#E6D9FF', '#C9A6FF', '#D9CBFF'], { a: [.5, .32, .95], b: [.86, .76, 1.0], c: [.72, .55, 1.0], d: [.80, .72, .96] }),
    ],
    params: params()
  }, CrescentScene);


  FX.addEffect({
    id: 'dipole', name: 'Dipole', category: 'Abstract', group: 'Abstract', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'Magnetic field lines around a spinning sphere.',
    description: 'Fine field lines loop around a dark, slowly turning sphere, as on a physics diagram.',
    palettes: [
      pal('cobalt', 'Cobalt', ['#599EFF', '#B3E6FF', '#385FDB', '#E6F2FF'], { a: [.35, .62, 1.0], b: [.7, .9, 1.0], c: [.22, .38, .85] }),
      pal('plasma', 'Plasma', ['#CC73FF', '#FFCCFF', '#8050DB', '#F5E6FF'], { a: [.8, .45, 1.0], b: [1, .8, 1], c: [.5, .3, .95] }),
      pal('jade', 'Jade', ['#40D9A6', '#CCFFF0', '#1F8073', '#E6FFF7'], { a: [.25, .85, .65], b: [.8, 1, .92], c: [.12, .5, .45] }),
      pal('amber', 'Amber', ['#FFA647', '#FFE6B3', '#B3661F', '#FFF4E0'], { a: [1, .65, .28], b: [1, .9, .7], c: [.7, .4, .12] }),
      pal('rose', 'Rose', ['#FF6B9E', '#FFD1E2', '#B33D6E', '#FFEAF2'], { a: [1.0, .38, .58], b: [1.0, .8, .88], c: [.66, .2, .4] }),
      pal('silver', 'Silver', ['#C9D6F2', '#FFFFFF', '#7C8CB8', '#F2F6FF'], { a: [.74, .82, .96], b: [.96, .98, 1], c: [.42, .5, .72] }),
    ],
    params: params()
  }, DipoleScene);




  /* ================================================================== */
  /* Colour scenes: Slime, Portal, Plasma, Magma                         */
  /* Saturated colour on true black: every scene keeps its void at 0.    */
  /* ================================================================== */

  /* SLIME — glossy, translucent goo dripping from a wavering ceiling. Drips stretch,
     neck down, let go and fall; the body is lit like a thick gel (subsurface core,
     fresnel rim, two soft studio highlights) with suspended specks drifting inside. */
  var SLIME_FS = 'uniform vec3 uA,uB,uC,uD;' + G_NOISE +
    'float smin(float a,float b,float k){float h=clamp(.5+.5*(b-a)/k,0.,1.);return mix(b,a,h)-k*h*(1.-h);}' +
    'float sdCap(vec2 p,vec2 a,vec2 b,float ra,float rb){vec2 pa=p-a,ba=b-a;float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.);return length(pa-ba*h)-mix(ra,rb,h);}' +
    'float W;' +
    'float map(vec2 p){' +
    ' float top=.5;' +
    ' float edge=top-.045-.018*sin(p.x*5.3+t*.21)-.012*sin(p.x*11.7-t*.33)-.010*vn(vec2(p.x*6.,t*.15));' +
    ' float d=edge-p.y;' +
    ' for(int i=0;i<7;i++){float fi=float(i);' +
    '  float hx=h21(vec2(fi,3.7));' +
    '  float x=(fi-3.)*.19*W+(hx-.5)*.08+.02*sin(t*.07+fi*1.7);' +
    '  float P=7.5+4.*h21(vec2(fi,9.1));float u=fract(t/P+hx);' +
    '  float e0=top-.045-.018*sin(x*5.3+t*.21)-.012*sin(x*11.7-t*.33);' +
    '  float grow=smoothstep(0.,.72,u);' +
    '  float L=mix(.02,.30+.12*hx,grow*grow);' +
    '  float det=smoothstep(.70,.80,u);' +
    '  float rb=mix(.022,.050+.012*hx,grow);' +
    '  float neckLen=L*(1.-det*.75);' +
    '  float rn=mix(.020,.007,grow)*(1.-det)+.0005;' +
    '  vec2 a=vec2(x,e0+.01),b=vec2(x+.006*sin(t*.4+fi),e0-neckLen);' +
    '  d=smin(d,sdCap(p,a,b,.030,rn),.035);' +
    '  float fall=max(u-.74,0.);' +
    '  vec2 c=vec2(x,e0-L-rb*.8-2.2*fall*fall*P*P*.025);' +
    '  vec2 q=p-c;q.y/=1.+fall*.9;' +
    '  float bd=length(q)-rb*(1.-.15*fall);' +
    '  d=smin(d,bd,mix(.045,.012,det));' +
    ' }' +
    ' return d;}' +
    'void main(){vec2 p=(gl_FragCoord.xy-.5*res)/res.y;W=res.x/res.y/1.7778;' +
    'float px=1.2/res.y;float d=map(p);' +
    'if(d>.06){o=vec4(0,0,0,1);return;}' +
    'vec2 e=vec2(.0016,0.);float th=.055;' +
    'float hC=smoothstep(0.,th,-d);' +
    'float hx=smoothstep(0.,th,-map(p+e.xy))-smoothstep(0.,th,-map(p-e.xy));' +
    'float hy=smoothstep(0.,th,-map(p+e.yx))-smoothstep(0.,th,-map(p-e.yx));' +
    'vec3 n=normalize(vec3(-hx,-hy,.09));' +
    'float cov=smoothstep(px,-px,d);' +
    'float thick=clamp(-d/.07,0.,1.);' +
    'float fr=pow(clamp(1.-n.z,0.,1.),2.4);' +
    'vec3 L1=normalize(vec3(-.45,.55,.7)),L2=normalize(vec3(.6,-.25,.75));' +
    'vec3 R=reflect(vec3(0,0,-1),n);' +
    'float sp=pow(max(dot(R,L1),0.),70.)*2.6+pow(max(dot(R,L2),0.),40.)*.7;' +
    'vec2 g=p*vec2(1.,1.)+vec2(0.,t*.012);vec2 gi=floor(g*34.),gf=fract(g*34.)-.5;' +
    'vec2 jo=vec2(h21(gi),h21(gi+7.))-.5;float spk=smoothstep(.10,.0,length(gf-jo*.6))*step(.86,h21(gi+3.1));' +
    'vec3 body=uA*(.025+.30*thick)*(.55+.45*vn(p*9.+t*.05))+uB*pow(thick,4.)*.55;' +
    'vec3 col=body+uC*fr*1.6+uD*sp*1.2+uB*spk*thick*.7;' +
    /* faint underglow just outside the goo so it reads as luminous, dying to zero */
    'vec3 halo=uA*.10*exp(-max(d,0.)*90.)*(1.-cov);' +
    'o=vec4(col*cov+halo,1.);}';

  /* PORTAL — a hovering ring of energy: a hot rim with flame licking outward, an inner
     event surface spiralling down into a far-off starfield, sparks flung off the edge. */
  var PORTAL_FS = 'uniform vec3 uA,uB,uC,uD;' + G_NOISE +
    'void main(){vec2 p=(gl_FragCoord.xy-.5*res)/res.y;' +
    'vec2 c=vec2(.03*sin(t*.023),.02*cos(t*.031));' +
    'vec2 q=p-c;q.y/=.93;' +
    'float r=length(q),a=atan(q.y,q.x);float R=.27;float d=r-R;' +
    'vec3 col=vec3(0.);' +
    /* inside: spiral event surface */
    'if(r<R+.01){' +
    ' float sa=a+.9/(r+.06)-t*.35;' +
    ' vec2 sp=vec2(cos(sa),sin(sa))*(r*3.+.3);' +
    ' float arms=fbm4(sp*2.2+vec2(0.,t*.25));' +
    ' float s2=fbm4(vec2(cos(sa),sin(sa))*1.7+vec2(log(r+.02)*1.6-t*.25,3.1));' +
    ' float sw=pow(smoothstep(.45,.95,arms*.6+s2*.55),2.2);' +
    ' float depth=smoothstep(0.,R,r);' +
    ' vec3 inner=mix(uA,uB,clamp(s2*1.3-.15,0.,1.));' +
    ' col+=inner*sw*(.15+1.6*depth*depth);' +
    /* the far side: stars dragged into the spiral */
    ' vec2 st=vec2(sa*6.,log(r+.02)*14.-t*.9);vec2 si=floor(st),sf=fract(st)-.5;' +
    ' float sh=h21(si);vec2 so=vec2(h21(si+1.3),h21(si+4.7))-.5;' +
    ' col+=uD*smoothstep(.09,0.,length(sf-so*.7))*step(.82,sh)*(.4+1.6*depth)*1.4;' +
    ' col+=uA*.25*exp(-r*30.);' +
    ' col*=smoothstep(R+.004,R-.004,r);' +
    '}' +
    /* rim: crisp hot core, turbulent flow around it */
    'vec2 dr=vec2(cos(a+t*.35),sin(a+t*.35));vec2 dr2=vec2(cos(a-t*.5),sin(a-t*.5));'+
    'float flow=fbm4(dr*2.6+vec2(d*25.,t*.2));' +
    'float flow2=fbm4(dr2*5.+vec2(t*.3,1.7));' +
    'float core=exp(-abs(d+.002*(flow2-.5))/.0022);' +
    'float halo=exp(-abs(d)/.018)*(.35+.65*flow);' +
    'col+=uC*core*2.4+mix(uB,uC,flow)*halo*.75;' +
    /* flames licking outward */
    'if(d>0.){vec2 dq=vec2(cos(a),sin(a));float fl=fbm4(dq*(4.+d*14.)+dr*1.5+vec2(t*.17,-t*.23));' +
    ' float tongue=pow(smoothstep(.5,1.,fl),3.5)*exp(-d*26.);' +
    ' col+=mix(uB,uC,.4)*tongue*1.6;}' +
    /* sparks thrown off tangentially */
    'for(int k=0;k<26;k++){float fk=float(k);float hk=h21(vec2(fk,1.9));' +
    ' float age=fract(t*(.22+.1*hk)+hk*7.);' +
    ' float a0=hk*6.2832+t*.2;float ang=a0+age*(1.2+.8*h21(vec2(fk,8.)));' +
    ' float rr=R+.004+age*(.18+.12*h21(vec2(fk,5.)));' +
    ' vec2 sp=c+vec2(cos(ang),sin(ang)*.93)*rr;' +
    ' float sd=length(p-sp);' +
    ' col+=mix(uC,uB,age)*pow(1.-age,2.)*(.00002/(sd*sd+.000006));' +
    '}' +
    'o=vec4(col,1.);}';

  /* PLASMA — an electric globe: a white-hot core throws branching filaments that wander
     to the glass, each pinned in a bright contact spot. Brightness breathes, never flashes. */
  var PLASMA_FS = 'uniform vec3 uA,uB,uC,uD;' + G_NOISE +
    'void main(){vec2 p=(gl_FragCoord.xy-.5*res)/res.y;' +
    'vec2 c=vec2(.02*sin(t*.019),.015*cos(t*.027));vec2 q=p-c;' +
    'float r=length(q),a=atan(q.y,q.x);' +
    'float rc=.045,Rg=.40;' +
    'vec3 col=vec3(0.);' +
    'float s=clamp((r-rc)/(Rg-rc),0.,1.);' +
    'if(r<Rg+.03&&r>rc*.5){' +
    ' for(int i=0;i<9;i++){float fi=float(i);' +
    '  float hi=h21(vec2(fi,2.3));' +
    '  float th=fi*.698+hi*.5+.55*sin(t*(.07+.05*hi)+fi*2.1)+.25*sin(t*.13+fi);' +
    '  float wig=(fbm4(vec2(s*3.2-t*.9,fi*7.3+t*.1))-.5)*1.1*s;' +
    '  float wig2=(vn(vec2(s*14.-t*3.,fi*3.1))-.5)*.22*s;' +
    '  float pa=th+wig+wig2;' +
    '  float da=a-pa;da=mod(da+3.14159,6.28318)-3.14159;' +
    '  float dist=abs(da)*r;' +
    '  float w=mix(.0024,.0012,s);' +
    '  float br=.75+.25*sin(t*(.9+.4*hi)+fi*3.)*sin(t*.37+fi);' +
    '  float f=exp(-dist/w)*1.1+exp(-dist/(w*9.))*.22;' +
    '  f*=smoothstep(Rg+.004,Rg-.006,r)*br;' +
    '  col+=mix(uA,uB,s)*f;' +
    /* branch: a thinner offshoot leaving mid-way */
    '  float bs=clamp((s-.45)/.55,0.,1.);' +
    '  float bpa=pa+(bs*bs)*(.35*(hi-.5)+.18)*sign(hi-.5);' +
    '  float bda=mod(a-bpa+3.14159,6.28318)-3.14159;' +
    '  col+=mix(uA,uB,s)*exp(-abs(bda)*r/(w*.7))*.6*step(.001,bs)*smoothstep(Rg,Rg-.01,r)*br;' +
    /* contact spot on the glass */
    '  vec2 cp=vec2(cos(pa),sin(pa))*Rg;float cd=length(q-cp);' +
    '  col+=uB*(.00004/(cd*cd+.00002))*br*.6;' +
    ' }' +
    '}' +
    /* core */
    'col+=uC*exp(-r/.018)*3.+uA*exp(-r/.07)*.35;' +
    'col+=uD*smoothstep(rc,rc-.003,r)*1.2;' +
    /* glass: a faint rim and a thin reflected highlight */
    'float rim=exp(-abs(r-Rg)/.0025)*.09;' +
    'float hl=exp(-abs(r-Rg*.93)/.004)*smoothstep(.55,1.,cos(a-2.3))*.18;' +
    'col+=uD*(rim+hl);' +
    'o=vec4(col,1.);}';

  /* MAGMA — a cooling lava field seen at an angle: black crust plates, glowing seams
     between them that brighten, cool and crawl. Blackbody colour from deep red to white. */
  var MAGMA_FS = 'uniform vec3 uA,uB,uC,uD;' + G_NOISE +
    'vec3 vor(vec2 x){vec2 n=floor(x),f=fract(x);vec2 mg,mr;float md=8.;' +
    ' for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 g=vec2(i,j);vec2 o2=vec2(h21(n+g),h21(n+g+19.7));' +
    '  o2=.5+.42*sin(t*.05+6.2831*o2);vec2 rr=g+o2-f;float d=dot(rr,rr);if(d<md){md=d;mr=rr;mg=g;}}' +
    ' md=8.;for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){vec2 g=mg+vec2(i,j);vec2 o2=vec2(h21(n+g),h21(n+g+19.7));' +
    '  o2=.5+.42*sin(t*.05+6.2831*o2);vec2 rr=g+o2-f;if(dot(mr-rr,mr-rr)>1e-5)md=min(md,dot(.5*(mr+rr),normalize(rr-mr)));}' +
    ' return vec3(md,mr);}' +
    'void main(){vec2 p=(gl_FragCoord.xy-.5*res)/res.y;' +
    'float den=.98-p.y*.92;float z=1.25/den;' +
    'vec2 w=vec2(p.x*z*1.2,z*2.2+t*.018)+vec2(.04*sin(t*.011),0.);' +
    'w+=(vec2(fbm4(w*.7+t*.01),fbm4(w*.7+7.3-t*.01))-.5)*.9;' +
    'vec3 v=vor(w*2.4);float e=v.x/2.4;' +
    'float pw=fwidth(e)*1.0+1e-5;' +
    'float heat=fbm4(w*.45+vec2(t*.02,-t*.013));heat=smoothstep(.42,.82,heat);' +
    'float width=mix(.0015,.016,heat)*(.6+.8*vn(w*3.));' +
    'float seam=smoothstep(width+pw,width-pw,e);' +
    'float glow=exp(-e/(width*2.2+.004));' +
    'float T=heat*(.55+.45*seam);' +
    'vec3 bb=mix(uA,uB,smoothstep(.15,.6,T));bb=mix(bb,uC,smoothstep(.6,1.,T));' +
    'float far=smoothstep(.50,-.05,p.y)*mix(1.,.35,smoothstep(.1,.45,p.y));' +
    'vec3 col=bb*(seam*(.15+2.4*heat*heat)+glow*heat*heat*.5)*far;' +
    /* ember specks on the crust near hot seams */
    'vec2 gi=floor(w*70.);float sk=step(.97,h21(gi))*smoothstep(.12,.0,length(fract(w*70.)-.5))*exp(-e*30.)*heat*heat;' +
    'col+=uB*sk*.6*far;' +
    'o=vec4(col,1.);}';

  var SlimeScene = makeGlowScene(SLIME_FS, { glow: .30, expo: 1.05 });
  var PortalScene = makeGlowScene(PORTAL_FS, { glow: .42, expo: 1.0 });
  var PlasmaScene = makeGlowScene(PLASMA_FS, { glow: .48, expo: 1.0 });
  var MagmaScene = makeGlowScene(MAGMA_FS, { glow: .38, expo: 1.05 });

  FX.addEffect({
    id: 'slime', name: 'Slime', category: 'Abstract', group: 'Abstract', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'Glowing slime dripping from above.',
    description: 'Thick, glossy slime hangs from the top of the screen. Drips swell, stretch, break off and fall.',
    palettes: [
      pal('toxic', 'Toxic', ['#7CFF2E', '#D9FF5A', '#B8FF9E', '#F2FFE0'], { a: [.25, 1.0, .08], b: [.75, 1.0, .25], c: [.55, 1.0, .5], d: [.95, 1.0, .9] }),
      pal('grape', 'Grape', ['#A33BFF', '#FF5AE0', '#C9A6FF', '#F5E8FF'], { a: [.55, .14, 1.0], b: [1.0, .3, .85], c: [.8, .65, 1.0], d: [1.0, .95, 1.0] }),
      pal('lagoon', 'Lagoon', ['#12D9C8', '#5AF2FF', '#9EE8FF', '#E6FDFF'], { a: [.05, .85, .75], b: [.3, .95, 1.0], c: [.6, .9, 1.0], d: [.9, 1.0, 1.0] }),
      pal('lava', 'Molten', ['#FF4A12', '#FFB01F', '#FF8F6B', '#FFF0E0'], { a: [1.0, .22, .04], b: [1.0, .68, .1], c: [1.0, .55, .4], d: [1.0, .95, .88] }),
      pal('bubblegum', 'Bubblegum', ['#FF4F9A', '#FF9ECF', '#FFC2E0', '#FFF0F7'], { a: [1.0, .22, .55], b: [1.0, .6, .82], c: [1.0, .78, .9], d: [1.0, .96, .98] }),
      pal('ectoplasm', 'Ectoplasm', ['#2EF2A0', '#2EB8FF', '#A6FFE0', '#E8FFF7'], { a: [.12, .95, .58], b: [.15, .7, 1.0], c: [.6, 1.0, .85], d: [.92, 1.0, .97] }),
    ],
    params: params()
  }, SlimeScene);

  FX.addEffect({
    id: 'portal', name: 'Portal', category: 'Space', group: 'Space', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'A ring of fire opening onto a starfield.',
    description: 'A floating ring of energy. Inside, a starfield spirals away into the distance and sparks fly off the edge.',
    palettes: [
      pal('ember', 'Ember', ['#FF5A1F', '#FFB347', '#FFE9C7', '#CFE3FF'], { a: [.9, .18, .05], b: [1.0, .48, .1], c: [1.0, .82, .55], d: [.8, .88, 1.0] }),
      pal('rift', 'Rift', ['#1E7BFF', '#7AE0FF', '#E6FAFF', '#FFD9F2'], { a: [.05, .3, 1.0], b: [.25, .75, 1.0], c: [.85, .97, 1.0], d: [1.0, .85, .95] }),
      pal('void', 'Void', ['#8A2EFF', '#FF3FD0', '#F7DFFF', '#C7F7FF'], { a: [.45, .1, 1.0], b: [1.0, .22, .78], c: [.97, .85, 1.0], d: [.78, .97, 1.0] }),
      pal('verdant', 'Verdant', ['#19E68C', '#B6FF4D', '#EFFFD9', '#E0F0FF'], { a: [.05, .8, .4], b: [.6, 1.0, .2], c: [.92, 1.0, .82], d: [.85, .92, 1.0] }),
      pal('crimson', 'Crimson', ['#E0142E', '#FF6A3D', '#FFE0D2', '#FFF2E0'], { a: [.8, .03, .1], b: [1.0, .32, .16], c: [1.0, .85, .78], d: [1.0, .94, .85] }),
    ],
    params: params()
  }, PortalScene);

  FX.addEffect({
    id: 'plasma', name: 'Plasma', category: 'Abstract', group: 'Abstract', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'Lightning inside a glass globe.',
    description: 'A plasma globe in a dark room. Branching filaments of light wander from the core to the glass.',
    palettes: [
      pal('tesla', 'Tesla', ['#8A4DFF', '#FF5AD2', '#FFFFFF', '#C9B8FF'], { a: [.45, .2, 1.0], b: [1.0, .3, .82], c: [1.0, .95, 1.0], d: [.78, .72, 1.0] }),
      pal('arc', 'Arc', ['#3B8CFF', '#7FF0FF', '#FFFFFF', '#B8DAFF'], { a: [.15, .45, 1.0], b: [.45, .94, 1.0], c: [.95, .98, 1.0], d: [.7, .85, 1.0] }),
      pal('neon', 'Neon', ['#FF3B6B', '#FFB13B', '#FFF6E8', '#FFC2CF'], { a: [1.0, .15, .35], b: [1.0, .65, .2], c: [1.0, .96, .9], d: [1.0, .78, .82] }),
      pal('radium', 'Radium', ['#2EFF8C', '#D2FF4D', '#F4FFF0', '#B8FFD9'], { a: [.12, 1.0, .5], b: [.8, 1.0, .25], c: [.95, 1.0, .94], d: [.7, 1.0, .85] }),
    ],
    params: params()
  }, PlasmaScene);

  FX.addEffect({
    id: 'magma', name: 'Magma', category: 'Nature', group: 'Nature', engine: 'webgl2', ownsBackground: true, ownFinish: true, badge: '',
    tagline: 'Glowing cracks in cooling lava.',
    description: 'A field of dark lava crust seen at a low angle. The cracks glow red to white and slowly shift as the plates move.',
    palettes: [
      pal('basalt', 'Basalt', ['#B3170A', '#FF6A12', '#FFE7A8', '#FFC07A'], { a: [.55, .03, .01], b: [1.0, .32, .04], c: [1.0, .88, .6], d: [1.0, .7, .4] }),
      pal('sulfur', 'Sulfur', ['#7A2E00', '#FFB300', '#FFFBD1', '#FFE07A'], { a: [.4, .1, 0.], b: [1.0, .65, 0.], c: [1.0, .98, .78], d: [1.0, .85, .4] }),
      pal('cobalt', 'Cobalt Fire', ['#0A1FB3', '#1F8CFF', '#D9F5FF', '#7FC8FF'], { a: [.02, .06, .6], b: [.08, .5, 1.0], c: [.85, .96, 1.0], d: [.5, .78, 1.0] }),
      pal('venom', 'Venom', ['#0F6B1F', '#5CFF2E', '#F0FFD9', '#B8FF8C'], { a: [.03, .35, .06], b: [.35, 1.0, .12], c: [.94, 1.0, .85], d: [.7, 1.0, .5] }),
      pal('rose', 'Rose Quartz', ['#7A0A3D', '#FF3D8C', '#FFE0EE', '#FF9EC7'], { a: [.42, .02, .16], b: [1.0, .22, .52], c: [1.0, .88, .94], d: [1.0, .62, .78] }),
    ],
    params: params()
  }, MagmaScene);


  /* ------------------------------------------------------------------ */
  /* VIDEO — any local clip as a screensaver                             */
  /* ------------------------------------------------------------------ */
  /* The chosen clip is copied into %APPDATA%\Nocturne\videos and served from
     https://nocturne-video.local/. saver.js publishes the active file name in FX.videoFile before
     configuring the renderer and the scene follows it. It is a plain 2D scene: the frame is drawn
     fitted into the source canvas so the post look, background, clock and OLED care all still apply. */
  function videoUrlFor(file) {
    if (!file) return '';
    if (/^(https?:|file:|blob:|data:)/i.test(file)) return file;
    return 'https://nocturne-video.local/' + encodeURIComponent(file);
  }
  function VideoScene(env) {
    FX.Scene.call(this, env);
    this.canvas = env.canvas;
    this.video = null; this.src = ''; this.wakeAt = -1;
  }
  VideoScene.prototype = Object.create(FX.Scene.prototype); VideoScene.prototype.constructor = VideoScene;
  VideoScene.prototype.dispose = function () {
    if (this.video) { try { this.video.pause(); this.video.removeAttribute('src'); this.video.load(); } catch (e) { } }
    this.video = null; this.src = '';
  };
  VideoScene.prototype._unload = function () {
    if (this.video) { try { this.video.pause(); this.video.removeAttribute('src'); this.video.load(); } catch (e) { } }
    this.video = null; this.src = '';
  };
  VideoScene.prototype._load = function (url) {
    this._unload();
    var v = document.createElement('video');
    v.muted = true; v.defaultMuted = true; v.volume = 0; v.loop = true; v.playsInline = true; v.autoplay = true; v.preload = 'auto';
    v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    v.style.cssText = 'position:fixed;left:-10000px;top:0;width:4px;height:4px;opacity:0;pointer-events:none;';
    v.src = url;
    this.video = v; this.src = url;
    try { document.body.appendChild(v); } catch (e) { }
    try { var pr = v.play(); if (pr && pr.catch) pr.catch(function () { }); } catch (e) { }
  };
  VideoScene.prototype.render = function (ctx, t, dt) {
    var W = this.canvas ? this.canvas.width : 0, H = this.canvas ? this.canvas.height : 0;
    if (!ctx || !W || !H) return;
    var want = videoUrlFor(FX.videoFile || '');
    if (want !== this.src) { if (want) this._load(want); else this._unload(); }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    var v = this.video;
    if (v) {
      var rate = (this.params && this.params.speed) || 1;
      if (v.playbackRate !== rate) { try { v.playbackRate = rate; } catch (e) { } }
      // some environments pause a muted autoplay clip when the window loses focus; nudge it back
      if (v.paused && t - this.wakeAt > 0.75) { this.wakeAt = t; try { var pr = v.play(); if (pr && pr.catch) pr.catch(function () { }); } catch (e) { } }
      var vw = v.videoWidth, vh = v.videoHeight;
      if (vw > 0 && vh > 0 && v.readyState >= 2) {
        var cover = this.params && this.params.fit === 'cover';
        var s = cover ? Math.max(W / vw, H / vh) : Math.min(W / vw, H / vh);
        var dw = vw * s, dh = vh * s;
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        try { ctx.drawImage(v, Math.round((W - dw) * 0.5), Math.round((H - dh) * 0.5), Math.round(dw), Math.round(dh)); } catch (e) { }
      }
    }
    ctx.restore();
  };

  FX.addEffect({
    id: 'video', name: 'Video', category: 'Video', group: 'Video', engine: '2d', ownsBackground: false, badge: '',
    tagline: 'Play your own video file.',
    description: 'Plays an MP4 or WebM file from your computer, looped and muted. Black bars stay fully black.',
    palettes: [
      { id: 'film', name: 'Film', colors: ['#F2F2F2', '#BFD4FF', '#FFD9B3', '#FFFFFF'] }
    ],
    params: [
      { key: 'speed', label: 'Playback speed', type: 'range', min: 0.25, max: 2, step: 0.05, def: 1, unit: '×' },
      { key: 'glow', label: 'Glow', type: 'range', min: 0.4, max: 1.6, step: 0.05, def: 1, unit: '×' },
      { key: 'fit', label: 'Fit', type: 'select', def: 'contain', options: [
        { value: 'contain', label: 'Contain · letterbox with true-black bars' },
        { value: 'cover', label: 'Cover · fill the frame, crop the edges' }
      ] },
      { key: 'palette', label: 'Palette', type: 'palette', def: null }
    ]
  }, VideoScene);
})(window);
