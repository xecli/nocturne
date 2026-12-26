/* Nocturne — Layered Art Rig.
   One reusable WebGL2 scene class for art-driven screensavers ("art packs"): cutout illustration layers
   composited in display space, procedural neon FX + particles drawn into a linear HDR light buffer, a
   bloom pyramid fed only by that light, and a combine pass that keeps the True-Black contract:
     - art plates are never tonemapped, bloomed, dithered or grained (authored colours and blacks are exact)
     - the light pass has a hard toe and a dither that only fires on non-zero light pixels
     - final = screen(art, light): zero over zero is exactly #000000 at any Non-black brightness setting
   Scenes are pure data (scene.json + PNG layers per pack); this file is the only engine code.
   Packs live in %APPDATA%\Nocturne\art\<pack>\ (served from https://nocturne.local/art/<pack>/ by the host)
   and are registered at page load from window.__NOCTURNE_BOOT__.artPacks. */
(function (global) {
  'use strict';
  var FX = global.NocturneFX, U = FX.util;
  var D2R = Math.PI / 180, TAU = Math.PI * 2;
  var DW = 1920, DH = 1080;       // design space: 1920x1080, origin top-left, y down

  /* ------------------------------------------------------------------ */
  /* GLSL                                                                */
  /* ------------------------------------------------------------------ */
  // fullscreen triangle without vertex buffers (gl_VertexID based)
  var VS2 = '#version 300 es\nout vec2 uv;void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}';
  var HEAD = '#version 300 es\nprecision highp float;precision highp sampler2D;in vec2 uv;out vec4 o;\n';

  var NOISE = 'float h21(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}' +
    'float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);float a=h21(i),b=h21(i+vec2(1.,0.)),c=h21(i+vec2(0.,1.)),d=h21(i+vec2(1.,1.));return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);}' +
    'float fbm3(vec2 p){float s=0.,a=.5;for(int i=0;i<3;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p+3.1;a*=.5;}return s/.875;}';

  /* A textured layer quad (full-screen pass in design space, rotated around its centre). */
  var LAYER_FS = 'uniform sampler2D uTex;uniform vec2 uRes,uCenter,uSize;uniform float uRot,uOpacity,uEmissive,uMode;uniform vec3 uTint;' +
    'void main(){vec2 p=uv*uRes-uCenter;float c=cos(uRot),s=sin(uRot);vec2 q=vec2(c*p.x+s*p.y,-s*p.x+c*p.y);vec2 luv=q/uSize+.5;' +
    'if(luv.x<0.||luv.x>1.||luv.y<0.||luv.y>1.){o=vec4(0.);return;}' +
    'vec4 t=texture(uTex,luv);' +
    'if(uMode<.5){o=vec4(t.rgb*t.a*uOpacity,t.a*uOpacity);}' +              /* art pass: premultiplied texture -> premultiplied output */
    'else{vec3 lin=pow(max(t.rgb*uTint,0.),vec3(2.2));o=vec4(lin*t.a*uEmissive*uOpacity,1.);}}';  /* light pass: non-premultiplied texture -> linear HDR */

  /* Neon ring: ellipse (shape 0) or rounded-rectangle TV frame (shape 1), additive linear light. */
  var RING_FS = 'uniform vec2 uRes,uCenter;uniform float uRx,uRy,uRot,uThick,uIntensity,uTime,uLoop,uShape,uCorner,uWobble,uWobFreq,uPulse;uniform vec3 uC0,uC1;' +
    'void main(){vec2 p=uv*uRes-uCenter;float c=cos(uRot),s=sin(uRot);p=vec2(c*p.x+s*p.y,-s*p.x+c*p.y);float d,g;' +
    'if(uShape<.5){vec2 r=vec2(max(uRx,1.),max(uRy,1.));vec2 q=p/r;float lq=max(length(q),1e-5);float lq2=max(length(p/(r*r)),1e-5);d=(lq-1.)*lq/lq2;g=clamp(p.x/(2.*r.x)+.5,0.,1.);}' +
    'else{float cr=min(uCorner,min(uRx,uRy));vec2 q=abs(p)-(vec2(uRx,uRy)-cr);d=length(max(q,0.))+min(max(q.x,q.y),0.)-cr;g=clamp(p.x/(2.*uRx)+.5,0.,1.);}' +
    'float ad=abs(d);float tw=max(uThick,.5);float core=exp(-(ad*ad)/(tw*tw*.28));float halo=exp(-ad/(tw*2.6));' +
    /* wobble runs in whole cycles per loop so the ring closes exactly at t = loop */
    'float ang=atan(p.y,p.x);float w=1.+uWobble*sin(ang*uWobFreq+uTime/uLoop*18.8495559);' +
    'float e=(core+halo*.05)*w*uIntensity*uPulse;vec3 col=mix(uC0,uC1,g);o=vec4(col*e,1.);}';

  /* Swirling portal disc: bright rim, spiral arms wound toward the eye, hot core, tight spill that dies to zero. */
  var PORTAL_FS = 'uniform vec2 uRes,uCenter;uniform float uRx,uRy,uRot,uTime,uLoop,uArms,uSwirl,uSpin,uIntensity,uPulse;uniform vec3 uC0,uC1,uC2;' + NOISE +
    'void main(){vec2 p0=uv*uRes-uCenter;float c=cos(uRot),s=sin(uRot);vec2 p=vec2(c*p0.x+s*p0.y,-s*p0.x+c*p0.y)/vec2(max(uRx,1.),max(uRy,1.));float r=length(p);' +
    'if(r>1.2){o=vec4(0.,0.,0.,1.);return;}' +
    'float ang=atan(p.y,p.x);' +
    /* noise drifts along a closed circle (one lap per loop) so the swirl is exactly periodic */
    'vec2 na=vec2(cos(uTime/uLoop*6.2831853),sin(uTime/uLoop*6.2831853));float n=fbm3(p*2.2+na*.62);float n2=fbm3(p*4.6-na*.9+7.3);' +
    /* spiral wind: the swirl tightens toward the eye, like matter falling inward */
    'float sw=ang+uSwirl*(1.-r)*(1.-r)+uTime*uSpin+(n-.5)*1.15;' +
    'float ph=.5+.5*sin(sw*uArms+r*2.4);' +
    'float armCore=smoothstep(.86,1.0,ph);' +                                /* hot ribbon core */
    'float armGlow=pow(ph,14.)*.30;' +                                       /* its own tight halo: ~0 in the dark gaps */
    'float arm2=smoothstep(.92,1.0,.5+.5*sin(sw*uArms*2.6-r*6.0+1.7));' +    /* fine filaments between the ribbons */
    'float flow=smoothstep(.42,1.,n2*.62+n*.38);' +                          /* breaks the ribbons into flowing streaks */
    'float disc=smoothstep(1.0,.94,r);float inside=smoothstep(.02,.62,r);' +
    'float amp=(.15+.85*flow)*disc*smoothstep(.05,.45,r)*(1.-.5*smoothstep(.55,.95,r));' +
    'float body=(armCore*2.3+armGlow+arm2*.65*inside)*amp;' +
    'float rim=exp(-pow((r-.965)/.017,2.))*2.1;' +                          /* crisp event-horizon ring */
    'float rim2=exp(-pow((r-.80)/.010,2.))*.26*smoothstep(.3,.7,n);' +      /* faint inner orbit ring */
    'float eye=exp(-r*r*18.)*.85;' +                                        /* small hot core, not a wide glow */
    'float spill=exp(-max(r-1.,0.)*30.)*.20*smoothstep(1.0,1.03,r)*(1.-smoothstep(1.10,1.2,r));' +   /* outside the rim only, dies to zero */
    'float e=(body+rim+rim2+eye)*uIntensity*uPulse;' +
    'vec3 col=mix(uC0,uC1,smoothstep(.15,1.,r));col=mix(col,uC2,clamp(armCore*1.15+eye*.9+rim*.45,0.,1.));' +
    'o=vec4(col*e+uC2*spill*uIntensity*uPulse,1.);}';

  /* Bloom pyramid. */
  var BRIGHT_FS = 'uniform sampler2D uTex;uniform vec2 uPx;uniform float uThr;void main(){vec2 h=uPx*.5;vec3 c=.25*(texture(uTex,uv+vec2(-h.x,-h.y)).rgb+texture(uTex,uv+vec2(h.x,-h.y)).rgb+texture(uTex,uv+vec2(-h.x,h.y)).rgb+texture(uTex,uv+vec2(h.x,h.y)).rgb);o=vec4(max(c-uThr,0.),1.);}';
  var DOWN_FS = 'uniform sampler2D uTex;uniform vec2 uPx;void main(){vec2 h=uPx*.5;o=.25*(texture(uTex,uv+vec2(-h.x,-h.y))+texture(uTex,uv+vec2(h.x,-h.y))+texture(uTex,uv+vec2(-h.x,h.y))+texture(uTex,uv+vec2(h.x,h.y)));}';
  var UP_FS = 'uniform sampler2D uTex;uniform vec2 uPx;uniform float uW;void main(){vec2 h=uPx*.5;vec4 c=.25*(texture(uTex,uv+vec2(-h.x,-h.y))+texture(uTex,uv+vec2(h.x,-h.y))+texture(uTex,uv+vec2(-h.x,h.y))+texture(uTex,uv+vec2(h.x,h.y)));o=c*uW;}';

  /* Final combine: art (display space, untouched) screen-blended with the finished light pass.
     True-black contract: L is toe-cut and dithered only where light exists, so a black pixel stays exactly 0. */
  var COMBINE_FS = 'uniform sampler2D uArt,uLight,uBloom;uniform vec2 uRes;uniform float uGlow,uExpo,uToe,uNb,uFade,uSeed;' +
    'void main(){vec4 a=texture(uArt,uv);vec3 B=texture(uBloom,uv).rgb;B=B/(1.+2.2*B);vec3 L=texture(uLight,uv).rgb+B*uGlow;' +
    'L=max(L*uExpo-uToe,0.);' +
    'float m=max(L.r,max(L.g,L.b));if(m>0.){float mm=(m*(2.51*m+.03))/(m*(2.43*m+.59)+.14);L*=mm/m;}' +
    'L=pow(clamp(L,0.,1.),vec3(1./2.2));' +
    'float n=fract(sin(dot(gl_FragCoord.xy+uSeed,vec2(12.9898,78.233)))*43758.5453)-.5;' +
    'L+=n/255.*step(.004,max(L.r,max(L.g,L.b)));' +
    'float cover=smoothstep(.10,.80,a.a);' +                                 /* opaque art blocks the light behind it */
    'vec3 Lc=L*(1.-.90*cover);' +                                            /* (keeps the characters their authored colours) */
    'vec3 A=a.rgb;vec3 c=clamp((A+Lc-A*Lc)*uNb,0.,1.)*uFade;o=vec4(c,1.);}';

  /* Glowing particles (drawn as GL points, additive into the light buffer). */
  var PT_VS = '#version 300 es\nin vec2 aPos;in float aSize;in vec3 aCol;in float aA;uniform vec2 uRes;out vec3 vCol;out float vA;' +
    'void main(){gl_Position=vec4(aPos.x/uRes.x*2.-1.,aPos.y/uRes.y*2.-1.,0.,1.);gl_PointSize=max(aSize,1.);vCol=aCol;vA=aA;}';
  var PT_FS = '#version 300 es\nprecision highp float;in vec3 vCol;in float vA;out vec4 o;' +
    'void main(){vec2 d=gl_PointCoord*2.-1.;float r=length(d);float a=exp(-r*r*3.4)*(1.-smoothstep(.80,1.,r));o=vec4(vCol*a*vA,1.);}';

  function mkProg(gl, fs, vs) {
    var p = gl.createProgram(), shaders = [];
    [[gl.VERTEX_SHADER, vs || VS2], [gl.FRAGMENT_SHADER, HEAD + fs]].forEach(function (pair) {
      var sh = gl.createShader(pair[0]);
      gl.shaderSource(sh, pair[1]); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        var log = gl.getShaderInfoLog(sh); gl.deleteShader(sh);
        throw new Error('Art rig shader: ' + log);
      }
      gl.attachShader(p, sh); shaders.push(sh);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Art rig link: ' + gl.getProgramInfoLog(p));
    shaders.forEach(function (s) { gl.deleteShader(s); });
    var u = {};
    return { p: p, u: function (n) { return n in u ? u[n] : (u[n] = gl.getUniformLocation(p, n)); } };
  }
  function mkPtsProg(gl) {
    var p = gl.createProgram(), shaders = [];
    [[gl.VERTEX_SHADER, PT_VS], [gl.FRAGMENT_SHADER, PT_FS]].forEach(function (pair) {
      var sh = gl.createShader(pair[0]);
      gl.shaderSource(sh, pair[1]); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('Art rig points: ' + gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh); shaders.push(sh);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Art rig points link: ' + gl.getProgramInfoLog(p));
    shaders.forEach(function (s) { gl.deleteShader(s); });
    return { p: p, aPos: gl.getAttribLocation(p, 'aPos'), aSize: gl.getAttribLocation(p, 'aSize'), aCol: gl.getAttribLocation(p, 'aCol'), aA: gl.getAttribLocation(p, 'aA'), uRes: gl.getUniformLocation(p, 'uRes') };
  }
  function mkTarget(gl, w, h, fmt) {
    var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt || gl.RGBA8, w, h, 0, gl.RGBA, fmt === gl.RGBA16F ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    var f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    return { t: t, f: f, w: w, h: h };
  }
  function delTarget(gl, t) { if (t) { try { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); } catch (e) { } } }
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
  function hexToLin(h) {
    if (typeof h !== 'string') return [1, 1, 1];
    var c = U.hexToRgb(h);
    return [Math.pow(c[0] / 255, 2.2), Math.pow(c[1] / 255, 2.2), Math.pow(c[2] / 255, 2.2)];
  }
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
  /* Kit normalisation                                                   */
  /* ------------------------------------------------------------------ */
  /* Snap a period (seconds) so that it divides the loop length: the motion then closes exactly at t = loop. */
  function snapP(p, loop) {
    p = Number(p) || 0;
    if (!(loop > 0) || !(p > 0)) return p;
    return loop / Math.max(1, Math.round(loop / p));
  }
  function normalizeKit(raw) {
    var kit = JSON.parse(JSON.stringify(raw || {}));
    var loop = kit.loop > 0 ? kit.loop : 24;
    kit.loop = loop;
    (kit.layers || []).forEach(function (L) {
      if (L.role === undefined) L.role = 'art';
      if (L.float) L.float.period = snapP(L.float.period, loop);
      if (L.sway) L.sway.period = snapP(L.sway.period, loop);
      if (L.breathe) L.breathe.period = snapP(L.breathe.period, loop);
      if (L.x === undefined) L.x = DW / 2; if (L.y === undefined) L.y = DH / 2;
      if (L.w === undefined) L.w = DW; if (L.h === undefined) L.h = DH;
    });
    (kit.fx || []).forEach(function (F) {
      if (F.pulse) F.pulse.period = snapP(F.pulse.period, loop);
      if (F.float) F.float.period = snapP(F.float.period, loop);
      /* rotation speeds are snapped so that the angle closes after one loop */
      if (F.spin !== undefined) { var turns = Math.round((F.spin * D2R * loop) / TAU); F._spin = turns * TAU / loop; } else F._spin = 0;
      if (F.rotSpeed !== undefined) { var t2 = Math.round((F.rotSpeed * D2R * loop) / TAU); F._rotSpeed = t2 * TAU / loop; } else F._rotSpeed = 0;
    });
    (kit.emitters || []).forEach(function (E) { E.life = snapP(E.life || 6, loop); });
    if (kit.camera) {
      if (kit.camera.zoom) kit.camera.zoom[1] = snapP(kit.camera.zoom[1], loop);
      if (kit.camera.drift) kit.camera.drift[2] = snapP(kit.camera.drift[2], loop);
    }
    return kit;
  }

  /* ------------------------------------------------------------------ */
  /* Scene class factory                                                 */
  /* ------------------------------------------------------------------ */
  function makeSceneClass(kit) {
    function ArtScene(env) {
      FX.Scene.call(this, env);
      this.gl = env.gl; this.canvas = env.canvas; this.lost = false; this.ready = false; this.assetsReady = false;
      this.time = 0; this.fade = 0; this.W = 0; this.H = 0; this.kit = kit;
      this.packLoading = true; this.packTiles = 0;   // fx_shot / art_shot wait on these
      this.layers = []; this.progs = null; this.targets = null; this.pending = 0;
      this.particles = []; this.ptBuf = null; this.ptVao = null; this.ptData = null; this.maxPoint = 256;
      var self = this;
      bindContext(this.canvas, this, function () { self._allocGL(); self._uploadAll(); self.resize(); });
      this._allocGL();
      this._loadAssets();
    }
    ArtScene.prototype = Object.create(FX.Scene.prototype); ArtScene.prototype.constructor = ArtScene;

    ArtScene.prototype._allocGL = function () {
      var gl = this.gl;
      this.progs = {
        layer: mkProg(gl, LAYER_FS), ring: mkProg(gl, RING_FS), portal: mkProg(gl, PORTAL_FS),
        bright: mkProg(gl, BRIGHT_FS), down: mkProg(gl, DOWN_FS), up: mkProg(gl, UP_FS), combine: mkProg(gl, COMBINE_FS),
        pts: mkPtsProg(gl)
      };
      try { var pr = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE); if (pr && pr[1]) this.maxPoint = pr[1]; } catch (e) { }
      this.ptBuf = gl.createBuffer();
      this.ptVao = gl.createVertexArray();
      gl.bindVertexArray(this.ptVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ptBuf);
      var st = 28;
      gl.enableVertexAttribArray(this.progs.pts.aPos); gl.vertexAttribPointer(this.progs.pts.aPos, 2, gl.FLOAT, false, st, 0);
      gl.enableVertexAttribArray(this.progs.pts.aSize); gl.vertexAttribPointer(this.progs.pts.aSize, 1, gl.FLOAT, false, st, 8);
      gl.enableVertexAttribArray(this.progs.pts.aCol); gl.vertexAttribPointer(this.progs.pts.aCol, 3, gl.FLOAT, false, st, 12);
      gl.enableVertexAttribArray(this.progs.pts.aA); gl.vertexAttribPointer(this.progs.pts.aA, 1, gl.FLOAT, false, st, 24);
      gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
      this.ready = false; this.targets = null;
    };

    ArtScene.prototype._loadAssets = function () {
      var self = this, base = kit.base || '';
      var specs = kit.layers || [];
      this.layers = specs.map(function (L) { return { spec: L, img: null, tex: null, w: 0, h: 0, ok: false }; });
      if (!specs.length) { this.assetsReady = true; this.packTiles = 1; this.packLoading = false; return; }
      this.pending = specs.length;
      this.layers.forEach(function (rec) {
        var img = new Image();
        rec.img = img;
        img.onload = function () {
          rec.w = img.naturalWidth || img.width; rec.h = img.naturalHeight || img.height; rec.ok = true;
          if (self.gl) self._uploadLayer(rec);
          self.pending--;
          if (self.pending <= 0) { self.assetsReady = true; self.packTiles = 1; self.packLoading = false; }
        };
        img.onerror = function () {
          rec.ok = false; self.pending--;
          if (typeof console !== 'undefined') console.error('[art] layer failed: ' + base + rec.spec.src);
          if (self.pending <= 0) { self.assetsReady = true; self.packTiles = 1; self.packLoading = false; }
        };
        img.src = base + rec.spec.src;
      });
    };

    ArtScene.prototype._uploadLayer = function (rec) {
      var gl = this.gl;
      if (!gl || !rec.img) return;
      if (rec.tex) { try { gl.deleteTexture(rec.tex); } catch (e) { } }
      var isLight = rec.spec.role === 'light';
      var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !isLight);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, rec.img); }
      catch (e) { if (typeof console !== 'undefined') console.error('[art] texture upload failed: ' + rec.spec.src); }
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      try { gl.generateMipmap(gl.TEXTURE_2D); } catch (e2) { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); }
      gl.bindTexture(gl.TEXTURE_2D, null);
      rec.tex = t;
    };
    ArtScene.prototype._uploadAll = function () {
      var self = this;
      this.layers.forEach(function (rec) { if (rec.ok) self._uploadLayer(rec); });
    };

    ArtScene.prototype._buildParticles = function () {
      var list = [];
      (kit.emitters || []).forEach(function (E, ei) {
        var rnd = U.mulberry32(9173 + (E.seed || 0) * 131 + ei * 17);
        var n = Math.max(0, Math.min(64, E.count | 0));
        for (var i = 0; i < n; i++) {
          list.push({
            e: E, u0: rnd(), rx: rnd(), ry: rnd(), s1: rnd(), s2: rnd(), sz: rnd(), al: rnd(), ci: Math.floor(rnd() * 4)
          });
        }
      });
      this.particles = list;
      this.ptData = new Float32Array(Math.max(1, list.length) * 7);
    };
    ArtScene.prototype._buildParticles();

    ArtScene.prototype.resize = function () {
      if (this.lost || !this.gl) return;
      var W = this.canvas.width, H = this.canvas.height;
      if (!W || !H) return;
      if (this.ready && W === this.W && H === this.H) return;
      this.W = W; this.H = H;
      var gl = this.gl, T = this.targets;
      if (T) { delTarget(gl, T.art); delTarget(gl, T.light); T.mips.forEach(function (m) { delTarget(gl, m); }); }
      T = { art: mkTarget(gl, W, H, gl.RGBA8), light: mkTarget(gl, W, H, gl.RGBA16F), mips: [] };
      var a = W >> 1, b = H >> 1;
      for (var i = 0; i < 4 && a > 8 && b > 8; i++) { T.mips.push(mkTarget(gl, a, b, gl.RGBA16F)); a >>= 1; b >>= 1; }
      this.targets = T;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.ready = true;
    };

    /* deterministic seek for tools (art_shot / thumbnails): jump to a time with the fade already complete */
    ArtScene.prototype._seek = function (t) { this.time = t || 0; this.fade = 1; };

    ArtScene.prototype.dispose = function () {
      unbindContext(this);
      var gl = this.gl, T = this.targets, self = this;
      if (gl) {
        if (T) { delTarget(gl, T.art); delTarget(gl, T.light); T.mips.forEach(function (m) { delTarget(gl, m); }); }
        this.layers.forEach(function (r) { if (r.tex) { try { gl.deleteTexture(r.tex); } catch (e) { } } r.tex = null; });
        if (this.progs) for (var k in this.progs) { try { gl.deleteProgram(this.progs[k].p); } catch (e2) { } }
        try { gl.deleteBuffer(this.ptBuf); gl.deleteVertexArray(this.ptVao); } catch (e3) { }
      }
      this.targets = null; this.progs = null; this.ready = false;
    };

    /* design space (1920x1080, y down) -> device pixels with camera */
    function camState(kit, T) {
      var cam = kit.camera, z = 1, dx = 0, dy = 0;
      if (cam) {
        if (cam.zoom) z = 1 + cam.zoom[0] * Math.sin(TAU * T / (cam.zoom[1] || kit.loop) + (cam.phase || 0));
        if (cam.drift) {
          dx = cam.drift[0] * Math.sin(TAU * T / (cam.drift[2] || kit.loop) + (cam.drift[3] || 0));
          dy = cam.drift[1] * Math.cos(TAU * T / (cam.drift[2] || kit.loop) + (cam.drift[3] || 0));
        }
      }
      return { z: z, dx: dx, dy: dy };
    }
    ArtScene.prototype._map = function (W, H, cam, x, y) {
      var s0 = Math.max(W / DW, H / DH), ox = (W - DW * s0) / 2, oy = (H - DH * s0) / 2;
      var px = ox + (DW / 2 + (x - DW / 2 + cam.dx) * cam.z) * s0;
      var pyTop = oy + (DH / 2 + (y - DH / 2 + cam.dy) * cam.z) * s0;
      return { px: px, py: H - pyTop, s: s0 * cam.z };
    };
    function tokColor(tok, palLin, fallback) {
      if (typeof tok === 'string' && tok.indexOf('fx') === 0) {
        var i = parseInt(tok.slice(2), 10) || 0; return palLin[i % palLin.length] || fallback;
      }
      if (typeof tok === 'string' && tok.charAt(0) === '#') return hexToLin(tok);
      return fallback;
    }

    ArtScene.prototype.render = function (ctx, t, dt) {
      if (this.lost || !this.ready || !this.W) return;
      var gl = this.gl, W = this.W, H = this.H, p = this.params || {}, T = this.time, kit = this.kit;
      var speed = p.speed || 1, glow = p.glow || 1;
      dt = Math.min(dt || 0.016, 0.1);
      if (this.assetsReady) { this.time += dt * speed; this.fade = Math.min(1, this.fade + dt * 1.9); }
      T = this.time;
      var fade = this.fade;
      var nb = (FX.tuning && FX.tuning.nonBlack) || 1;
      var palHex = (this.palette && this.palette.colors) || ['#7CFF3A', '#B6FF5C', '#B44DFF', '#5FE6FF'];
      var palLin = palHex.map(hexToLin);
      var cam = camState(kit, T), tg = this.targets, progs = this.progs;

      if (fade <= 0) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
        gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        return;
      }

      /* ---- 1. art pass: cutout layers in display space, premultiplied over ---- */
      gl.bindFramebuffer(gl.FRAMEBUFFER, tg.art.f); gl.viewport(0, 0, W, H);
      gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      var self = this;
      this.layers.forEach(function (rec) {
        var L = rec.spec; if (L.role === 'light' || !rec.tex || !rec.ok) return;
        var x = L.x, y = L.y, rot = (L.rot || 0) * D2R, sc = 1, op = L.opacity === undefined ? 1 : L.opacity;
        if (L.float) {
          var pf = L.float.period || kit.loop, ph = L.float.phase || 0;
          x += (L.float.x || 0) * Math.sin(TAU * T / pf + ph);
          y += (L.float.y || 0) * Math.cos(TAU * T / pf + ph);
        }
        if (L.sway) rot += L.sway.deg * D2R * Math.sin(TAU * T / (L.sway.period || kit.loop) + (L.sway.phase || 0));
        if (L.breathe) sc = 1 + L.breathe.amp * Math.sin(TAU * T / (L.breathe.period || kit.loop) + (L.breathe.phase || 0));
        var m = self._map(W, H, cam, x, y);
        useProg(gl, progs.layer, tg.art, W, H, { uTex: { t: rec.tex } }, {
          uRes: [W, H], uCenter: [m.px, m.py], uSize: [L.w * m.s * sc, L.h * m.s * sc], uRot: rot, uOpacity: op, uEmissive: 0, uMode: 0, uTint: [1, 1, 1]
        });
        drawTri(gl);
      });

      /* ---- 2. light pass: procedural neon FX + light layers + particles, linear HDR additive ---- */
      gl.bindFramebuffer(gl.FRAMEBUFFER, tg.light.f); gl.viewport(0, 0, W, H);
      gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      (kit.fx || []).forEach(function (F) {
        var x = F.x, y = F.y, rot = (F.rot || 0) * D2R + (F._rotSpeed || 0) * T;
        if (F.float) {
          var pf = F.float.period || kit.loop, ph = F.float.phase || 0;
          x += (F.float.x || 0) * Math.sin(TAU * T / pf + ph);
          y += (F.float.y || 0) * Math.cos(TAU * T / pf + ph);
        }
        var m = self._map(W, H, cam, x, y);
        var pulse = 1 + (F.pulse ? (F.pulse.amt || 0) * Math.sin(TAU * T / (F.pulse.period || kit.loop) + (F.pulse.phase || 0)) : 0);
        var c0 = tokColor(F.colors && F.colors[0], palLin, palLin[0]);
        var c1 = tokColor(F.colors && F.colors[1], palLin, palLin[1] || c0);
        var c2 = tokColor(F.colors && F.colors[2], palLin, palLin[2] || c0);
        var inten = (F.intensity === undefined ? 1 : F.intensity) * (p.intensity || 1);
        if (F.type === 'portal') {
          useProg(gl, progs.portal, tg.light, W, H, {}, {
            uRes: [W, H], uCenter: [m.px, m.py], uRx: F.rx * m.s, uRy: F.ry * m.s, uRot: rot, uTime: T, uLoop: kit.loop,
            uArms: F.arms || 3, uSwirl: F.swirl === undefined ? 2.2 : F.swirl, uSpin: F._spin || 0,
            uIntensity: inten, uPulse: pulse, uC0: c0, uC1: c1, uC2: c2
          });
        } else {
          useProg(gl, progs.ring, tg.light, W, H, {}, {
            uRes: [W, H], uCenter: [m.px, m.py], uRx: F.rx * m.s, uRy: F.ry * m.s, uRot: rot,
            uThick: (F.thick || 5) * m.s, uIntensity: inten, uTime: T, uLoop: kit.loop, uShape: F.shape === 'frame' ? 1 : 0,
            uCorner: (F.corner || 0) * m.s, uWobble: F.wobble || 0, uWobFreq: F.wobFreq || 7, uPulse: pulse, uC0: c0, uC1: c1
          });
        }
        drawTri(gl);
      });
      this.layers.forEach(function (rec) {
        var L = rec.spec; if (L.role !== 'light' || !rec.tex || !rec.ok) return;
        var x = L.x, y = L.y, rot = (L.rot || 0) * D2R, sc = 1, op = L.opacity === undefined ? 1 : L.opacity;
        if (L.float) {
          var pf = L.float.period || kit.loop, ph = L.float.phase || 0;
          x += (L.float.x || 0) * Math.sin(TAU * T / pf + ph);
          y += (L.float.y || 0) * Math.cos(TAU * T / pf + ph);
        }
        if (L.sway) rot += L.sway.deg * D2R * Math.sin(TAU * T / (L.sway.period || kit.loop) + (L.sway.phase || 0));
        if (L.breathe) sc = 1 + L.breathe.amp * Math.sin(TAU * T / (L.breathe.period || kit.loop) + (L.breathe.phase || 0));
        var pl = 1 + (L.pulse ? (L.pulse.amt || 0) * Math.sin(TAU * T / (L.pulse.period || kit.loop) + (L.pulse.phase || 0)) : 0);
        var m = self._map(W, H, cam, x, y);
        var tint = L.tint ? tokColor(L.tint, palLin, [1, 1, 1]) : [1, 1, 1];
        useProg(gl, progs.layer, tg.light, W, H, { uTex: { t: rec.tex } }, {
          uRes: [W, H], uCenter: [m.px, m.py], uSize: [L.w * m.s * sc, L.h * m.s * sc], uRot: rot, uOpacity: op,
          uEmissive: (L.emissive || 1) * (p.glow || 1) * pl, uMode: 1, uTint: tint
        });
        drawTri(gl);
      });
      /* particles */
      if (this.particles.length) {
        var arr = this.ptData, n = 0, glInt = p.intensity || 1;
        for (var i = 0; i < this.particles.length && n < arr.length / 7; i++) {
          var q = this.particles[i], E = q.e, life = E.life || kit.loop;
          var u = ((q.u0 + T / life) % 1 + 1) % 1;
          var env = Math.sin(Math.PI * u); env = env * env * (E.kind === 'orb' ? 1 : 0.9 + 0.1 * Math.sin(TAU * (u * 3 + q.s1)));
          var x = E.x + (q.rx * 2 - 1) * (E.spread ? E.spread[0] : 0) + (E.sway || 0) * Math.sin(TAU * (u * (E.swayCycles || 1) + q.s1));
          var y = E.y - (E.rise || 0) * u + (q.ry * 2 - 1) * (E.spread ? E.spread[1] : 0);
          var m = self._map(W, H, cam, x, y);
          var sz = (E.size || 10) * m.s * (0.65 + 0.7 * q.sz) * (E.grow ? (1 + E.grow * (u - 0.5)) : 1);
          if (sz > self.maxPoint) sz = self.maxPoint;
          var col = tokColor(q.e.colors ? q.e.colors[q.ci % q.e.colors.length] : ('fx' + (q.ci % 4)), palLin, palLin[0]);
          var a = env * (0.55 + 0.45 * q.al) * (E.intensity === undefined ? 1 : E.intensity) * glInt;
          var o = n * 7;
          arr[o] = m.px; arr[o + 1] = m.py; arr[o + 2] = sz; arr[o + 3] = col[0]; arr[o + 4] = col[1]; arr[o + 5] = col[2]; arr[o + 6] = a;
          n++;
        }
        if (n > 0) {
          gl.useProgram(progs.pts.p);
          gl.uniform2f(progs.pts.uRes, W, H);
          gl.bindVertexArray(self.ptVao);
          gl.bindBuffer(gl.ARRAY_BUFFER, self.ptBuf);
          gl.bufferData(gl.ARRAY_BUFFER, arr.subarray(0, n * 7), gl.DYNAMIC_DRAW);
          gl.drawArrays(gl.POINTS, 0, n);
          gl.bindVertexArray(null);
        }
      }

      /* ---- 3. bloom pyramid, fed only by the HDR light buffer ---- */
      gl.disable(gl.BLEND);
      var mips = tg.mips, m0 = mips[0];
      useProg(gl, progs.bright, m0, W, H, { uTex: { t: tg.light.t } }, { uPx: [1 / W, 1 / H], uThr: 1.3 });
      drawTri(gl);
      for (var k = 1; k < mips.length; k++) {
        useProg(gl, progs.down, mips[k], W, H, { uTex: { t: mips[k - 1].t } }, { uPx: [1 / mips[k - 1].w, 1 / mips[k - 1].h] });
        drawTri(gl);
      }
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (var j = mips.length - 1; j > 0; j--) {
        useProg(gl, progs.up, mips[j - 1], W, H, { uTex: { t: mips[j].t } }, { uPx: [1 / mips[j].w, 1 / mips[j].h], uW: 0.82 });
        drawTri(gl);
      }
      gl.disable(gl.BLEND);

      /* ---- 4. combine to the display canvas ---- */
      useProg(gl, progs.combine, null, W, H, { uArt: { t: tg.art.t }, uLight: { t: tg.light.t }, uBloom: { t: m0.t } }, {
        uRes: [W, H], uGlow: 0.44 * glow, uExpo: 1.0 + 0.12 * (glow - 1), uToe: 0.004, uNb: nb, uFade: fade, uSeed: (T * 60) % 97
      });
      drawTri(gl);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    };

    return ArtScene;
  }

  /* ------------------------------------------------------------------ */
  /* Pack registration                                                   */
  /* ------------------------------------------------------------------ */
  function palettesForKit(kit) {
    var pal = kit.palettes && kit.palettes.length ? kit.palettes : [{ id: 'default', name: 'Default', fx: ['#7CFF3A', '#B6FF5C', '#B44DFF', '#5FE6FF'] }];
    return pal.map(function (p) {
      var fx = (p.fx && p.fx.length ? p.fx : ['#7CFF3A', '#B6FF5C', '#B44DFF', '#5FE6FF']).slice(0, 4);
      while (fx.length < 4) fx.push(fx[fx.length - 1]);
      return { id: String(p.id), name: String(p.name || p.id), colors: fx.slice(), fx: fx.slice() };
    });
  }
  function paramsForKit() {
    return [
      { key: 'speed', label: 'Motion speed', type: 'range', min: 0.25, max: 2, step: 0.05, def: 1, unit: '×' },
      { key: 'glow', label: 'Glow', type: 'range', min: 0.4, max: 1.6, step: 0.05, def: 1, unit: '×' },
      { key: 'intensity', label: 'Neon intensity', type: 'range', min: 0.4, max: 1.8, step: 0.05, def: 1, unit: '×' },
      { key: 'palette', label: 'Palette', type: 'palette', def: null }
    ];
  }
  function registerPack(pack, base) {
    if (!pack || !pack.id) return null;
    if (FX.EFFECTS.some(function (e) { return e.id === pack.id; })) return null;
    var kit = normalizeKit(pack);
    kit.id = String(pack.id);
    kit.base = (base !== undefined ? base : (pack.base || '')) || '';
    if (kit.base && kit.base.charAt(kit.base.length - 1) !== '/') kit.base += '/';
    var palettes = palettesForKit(kit);
    var meta = {
      id: kit.id, name: String(pack.name || kit.id), category: String(pack.category || 'Showcase'), group: String(pack.group || 'Art'),
      tagline: String(pack.tagline || ''), description: String(pack.description || ''),
      engine: 'webgl2', ownsBackground: true, ownFinish: true, locksBackground: true, nativeRes: true,
      suppressClock: pack.clock !== true, badge: String(pack.badge || 'ART'),
      palettes: palettes, params: paramsForKit(),
      thumb: kit.base + String(pack.thumb || 'thumb.jpg'),
      artPack: true, loop: kit.loop
    };
    FX.addEffect(meta, makeSceneClass(kit));
    return kit.id;
  }
  function registerPacks(list) {
    var out = [];
    (list || []).forEach(function (p) { var id = registerPack(p, p && p.base); if (id) out.push(id); });
    return out;
  }

  FX.Art = { registerPack: registerPack, registerPacks: registerPacks, normalizeKit: normalizeKit, version: '1.0.0' };

  var boot = global.__NOCTURNE_BOOT__;
  if (boot && boot.artPacks && boot.artPacks.length) {
    try { registerPacks(boot.artPacks); } catch (e) { if (global.console) console.error('art packs: ' + e); }
  }
  if (global.__NOCTURNE_ART_PACKS__ && global.__NOCTURNE_ART_PACKS__.length) {
    try { registerPacks(global.__NOCTURNE_ART_PACKS__); } catch (e2) { if (global.console) console.error('art packs: ' + e2); }
  }
})(window);
