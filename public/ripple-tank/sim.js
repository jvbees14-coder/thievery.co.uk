/* Ripple Tank — the wave engine.

   The water surface is a grid of heights u(x, y) that obeys the damped wave
   equation

       ∂²u/∂t² = c(x,y)² ∇²u − γ ∂u/∂t + sources

   stepped with the standard leapfrog (central differences in time) and the
   isotropic nine-point Laplacian, so circles stay round rather than going
   squarish along the grid diagonals. Everything is in real units: one cell is
   0.75 mm, open water carries waves at 25 cm/s (a shallow ripple tank), and
   each step is 1.5 ms, which makes the Courant number c·dt/h = 0.5, well
   inside the scheme's stability limit (√3/2 for this stencil).

   The visible tank (480 × 320 cells, 36 × 24 cm) sits inside a sponge 48
   cells deep where the damping rises smoothly, so waves leave through the
   edges instead of bouncing back. Walls are hard: the surface slopes to zero
   at them (a mirror condition), which is how water and sound both reflect.
   Shallow patches lower c, which bends waves (refraction), as depth does in
   a real tank.

   The grid lives on the GPU as an RGBA float texture, ping-ponged each step:
     R = u now, G = u one step ago, B = time-averaged u² (the intensity),
     A = 1 inside a wall.
   Small readback passes sample chosen points (puzzle targets, the ear) into
   a strip that is read back asynchronously, so the page never waits on the
   GPU. */

const RT_CELL_MM = 0.75;              // grid spacing h
const RT_C = 250;                     // wave speed in open water, mm/s
const RT_COURANT = 0.5;               // c·dt/h
const RT_DT = RT_COURANT * RT_CELL_MM / RT_C;   // 0.0015 s per step
const RT_STEPS_PER_S = 1 / RT_DT;    // ≈ 667
const RT_NX = 480, RT_NY = 320;       // visible tank, cells
const RT_SPONGE = 96;                 // absorbing border, cells
const RT_TX = RT_NX + 2 * RT_SPONGE, RT_TY = RT_NY + 2 * RT_SPONGE;
const RT_SPONGE_MAX = 0.05;           // damping per step at the outer edge
const RT_MAX_SRC = 16;
const RT_MAX_PROBES = 64;
const RT_TRACE_W = 256;
const RT_INT_ALPHA = 1 / 150;         // intensity averaging: τ ≈ 0.23 s

const rtLambdaCells = (f) => RT_C / f / RT_CELL_MM;

const RT_VS = `#version 300 es
in vec2 aPos;
uniform mat3 uM;      // maps aPos (0..1 unit square) to clip space
out vec2 vUV;
void main() {
  vUV = aPos;
  vec3 p = uM * vec3(aPos, 1.0);
  gl_Position = vec4(p.xy, 0.0, 1.0);
}`;

const RT_STEP_FS = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D uState;
uniform highp sampler2D uStatic;   // R wall, G sponge damping, B (c/c0)^2
uniform float uC2;
uniform float uDamp;
uniform float uIntK;
uniform int uNSrc;
uniform vec4 uSrc[${RT_MAX_SRC}];   // x, y, value this step, kind (0 point, 1 line)
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (p.x < 1 || p.y < 1 || p.x > ${RT_TX - 2} || p.y > ${RT_TY - 2}) { o = vec4(0.0); return; }
  vec4 st = texelFetch(uStatic, p, 0);
  if (st.r > 0.5) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec4 c = texelFetch(uState, p, 0);
  float u = c.r;
  vec4 n  = texelFetch(uState, p + ivec2( 0,  1), 0);
  vec4 s  = texelFetch(uState, p + ivec2( 0, -1), 0);
  vec4 e  = texelFetch(uState, p + ivec2( 1,  0), 0);
  vec4 w  = texelFetch(uState, p + ivec2(-1,  0), 0);
  vec4 ne = texelFetch(uState, p + ivec2( 1,  1), 0);
  vec4 nw = texelFetch(uState, p + ivec2(-1,  1), 0);
  vec4 se = texelFetch(uState, p + ivec2( 1, -1), 0);
  vec4 sw = texelFetch(uState, p + ivec2(-1, -1), 0);
  // A wall neighbour mirrors this cell: zero slope into the wall (hard reflection).
  float fn = mix(n.r, u, n.a), fs = mix(s.r, u, s.a), fe = mix(e.r, u, e.a), fw = mix(w.r, u, w.a);
  float fne = mix(ne.r, u, ne.a), fnw = mix(nw.r, u, nw.a), fse = mix(se.r, u, se.a), fsw = mix(sw.r, u, sw.a);
  float lap = (4.0 * (fn + fs + fe + fw) + (fne + fnw + fse + fsw) - 20.0 * u) / 6.0;
  float d = st.g + uDamp;
  float un = (2.0 * u - (1.0 - d) * c.g + uC2 * st.b * lap) / (1.0 + d);
  vec2 q = vec2(p) + 0.5;
  for (int i = 0; i < ${RT_MAX_SRC}; i++) {
    if (i >= uNSrc) break;
    vec4 sr = uSrc[i];
    float r2 = sr.w < 0.5 ? dot(q - sr.xy, q - sr.xy) : (q.x - sr.x) * (q.x - sr.x);
    if (r2 < 16.0) un += sr.z * exp(-r2 * 0.35);
  }
  float I = c.b + (un * un - c.b) * uIntK;
  o = vec4(un, u, I, 0.0);
}`;

// Colour pass: one texel per visible cell, into an 8-bit texture the screen
// pass then stretches with hardware filtering.
const RT_COLOR_FS = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D uState;
uniform highp sampler2D uStatic;
uniform int uView;        // 0 height, 1 intensity
uniform float uGain;
uniform float uIGain;
uniform float uShade;
out vec4 o;
vec3 heightCol(float h) {
  // Gentle on purpose: typical waves use the middle of the range (no hard
  // black-and-white bands strobing at 10 Hz); only big waves near sources compress.
  float t = tanh(0.5 * asinh(h * uGain));    // −1 … 1, log-like for big waves
  vec3 mid = vec3(0.07, 0.25, 0.34);
  vec3 lo = vec3(0.035, 0.13, 0.21);
  vec3 hi = vec3(0.40, 0.68, 0.76);
  return t < 0.0 ? mix(mid, lo, -t) : mix(mid, hi, t);
}
vec3 inferno(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 a = vec3(0.004, 0.004, 0.03), b = vec3(0.34, 0.06, 0.43), c = vec3(0.85, 0.27, 0.23), d = vec3(0.99, 0.70, 0.17), e = vec3(0.99, 0.99, 0.80);
  if (t < 0.25) return mix(a, b, t / 0.25);
  if (t < 0.5) return mix(b, c, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(c, d, (t - 0.5) / 0.25);
  return mix(d, e, (t - 0.75) / 0.25);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) + ivec2(${RT_SPONGE});
  vec4 c = texelFetch(uState, p, 0);
  vec4 st = texelFetch(uStatic, p, 0);
  if (st.r > 0.5) {
    // Walls: pale stone with a little edge shading.
    float edge = texelFetch(uStatic, p + ivec2(1, 0), 0).r + texelFetch(uStatic, p + ivec2(-1, 0), 0).r
               + texelFetch(uStatic, p + ivec2(0, 1), 0).r + texelFetch(uStatic, p + ivec2(0, -1), 0).r;
    o = vec4(mix(vec3(0.62, 0.60, 0.55), vec3(0.86, 0.84, 0.78), edge / 4.0), 1.0);
    return;
  }
  vec3 col;
  float shallow = 1.0 - st.b;   // 0 open water … ~0.6 shallow
  if (uView == 0) {
    col = heightCol(c.r);
    if (uShade > 0.5) {
      float e = texelFetch(uState, p + ivec2(1, 0), 0).r, w = texelFetch(uState, p + ivec2(-1, 0), 0).r;
      float n = texelFetch(uState, p + ivec2(0, 1), 0).r, s = texelFetch(uState, p + ivec2(0, -1), 0).r;
      float ge = asinh(e * uGain) - asinh(w * uGain), gn = asinh(n * uGain) - asinh(s * uGain);
      vec3 nrm = normalize(vec3(-ge * 1.2, -gn * 1.2, 1.0));
      vec3 L = normalize(vec3(-0.45, 0.55, 0.7));
      float diff = dot(nrm, L) - L.z;
      float spec = pow(max(dot(reflect(-L, nrm), vec3(0.0, 0.0, 1.0)), 0.0), 60.0);
      col += diff * 0.14 + spec * 0.05;
    }
    col = mix(col, col * vec3(1.05, 1.15, 0.85) + vec3(0.05, 0.06, 0.0), shallow * 0.9);
  } else {
    float I = max(c.b, 0.0);
    col = inferno(1.0 - exp(-sqrt(I) * uIGain));
    col = mix(col, col + vec3(0.04, 0.06, 0.02), shallow);
  }
  o = vec4(col, 1.0);
}`;

const RT_BLIT_FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex;
in vec2 vUV;
out vec4 o;
void main() { o = texture(uTex, vUV); }`;

// Samples the field at arbitrary points (bilinear), one point per output texel.
const RT_PROBE_FS = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D uState;
uniform vec2 uPts[${RT_MAX_PROBES}];
uniform int uBase;
out vec4 o;
vec4 at(ivec2 p) { return texelFetch(uState, clamp(p, ivec2(0), ivec2(${RT_TX - 1}, ${RT_TY - 1})), 0); }
void main() {
  int i = int(gl_FragCoord.x) - uBase;
  vec2 q = uPts[clamp(i, 0, ${RT_MAX_PROBES - 1})] + vec2(${RT_SPONGE}.0) - 0.5;
  ivec2 b = ivec2(floor(q));
  vec2 f = q - vec2(b);
  vec4 v = mix(mix(at(b), at(b + ivec2(1, 0)), f.x), mix(at(b + ivec2(0, 1)), at(b + ivec2(1, 1)), f.x), f.y);
  o = vec4(v.r, v.b, v.a, 1.0);
}`;

const RT_CLEAR_FS = `#version 300 es
precision highp float;
uniform highp sampler2D uStatic;
out vec4 o;
void main() { o = vec4(0.0, 0.0, 0.0, texelFetch(uStatic, ivec2(gl_FragCoord.xy), 0).r > 0.5 ? 1.0 : 0.0); }`;

class RippleSim {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This needs WebGL 2, which this browser does not offer.');
    this.gl = gl;
    this.canvas = canvas;
    if (gl.getExtension('EXT_color_buffer_float')) {
      this.fmt = { internal: gl.RGBA32F, type: gl.FLOAT, read: gl.FLOAT, half: false };
    } else if (gl.getExtension('EXT_color_buffer_half_float')) {
      this.fmt = { internal: gl.RGBA16F, type: gl.HALF_FLOAT, read: gl.HALF_FLOAT, half: true };
    } else {
      throw new Error('This browser cannot render to float textures, which the wave grid needs.');
    }
    this.time = 0;
    this.steps = 0;
    this.damp = 0.0006;
    this.view = 0;
    this.shade = 1;
    this.gain = 2.2;
    this.igain = 3.2;
    this.sources = [];    // filled by the app each step: {x, y, value, kind}
    this._build();
    this.wall = new Uint8Array(RT_TX * RT_TY);
    this.speed2 = new Float32Array(RT_TX * RT_TY).fill(1);
    this.sponge = new Float32Array(RT_TX * RT_TY);
    for (let j = 0; j < RT_TY; j++) for (let i = 0; i < RT_TX; i++) {
      const dx = Math.max(0, RT_SPONGE - i, i - (RT_TX - 1 - RT_SPONGE));
      const dy = Math.max(0, RT_SPONGE - j, j - (RT_TY - 1 - RT_SPONGE));
      const t = Math.min(1, Math.hypot(dx, dy) / RT_SPONGE);
      this.sponge[j * RT_TX + i] = RT_SPONGE_MAX * t * t;
    }
    this.uploadStatic();
    this.clear();
    this._reads = [];
  }

  _shader(type, src) {
    const gl = this.gl, s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  _program(fs) {
    const gl = this.gl, p = gl.createProgram();
    gl.attachShader(p, this._shader(gl.VERTEX_SHADER, RT_VS));
    gl.attachShader(p, this._shader(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      const name = info.name.replace(/\[0\]$/, '');
      u[name] = gl.getUniformLocation(p, info.name);
    }
    return { p, u };
  }
  _tex(w, h, internal, format, type, filter) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  _fbo(tex) {
    const gl = this.gl, f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    if (!ok) throw new Error('The wave grid could not be set up on this GPU.');
    return f;
  }
  _build() {
    const gl = this.gl, F = this.fmt;
    this.pStep = this._program(RT_STEP_FS);
    this.pColor = this._program(RT_COLOR_FS);
    this.pBlit = this._program(RT_BLIT_FS);
    this.pProbe = this._program(RT_PROBE_FS);
    this.pClear = this._program(RT_CLEAR_FS);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.state = [0, 1].map(() => this._tex(RT_TX, RT_TY, F.internal, gl.RGBA, F.type, gl.NEAREST));
    this.stateFbo = this.state.map(t => this._fbo(t));
    this.cur = 0;
    this.staticTex = this._tex(RT_TX, RT_TY, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST);
    this.colorTex = this._tex(RT_NX, RT_NY, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.colorFbo = this._fbo(this.colorTex);
    this.probeTex = this._tex(RT_MAX_PROBES, 1, F.internal, gl.RGBA, F.type, gl.NEAREST);
    this.probeFbo = this._fbo(this.probeTex);
    this.traceTex = this._tex(RT_TRACE_W, 1, F.internal, gl.RGBA, F.type, gl.NEAREST);
    this.traceFbo = this._fbo(this.traceTex);
    this.unit = new Float32Array([2, 0, 0, 0, 2, 0, -1, -1, 1]);   // unit square → full clip space
    this.srcBuf = new Float32Array(RT_MAX_SRC * 4);
    this.probeBuf = new Float32Array(RT_MAX_PROBES * 2);
  }

  /** Re-sends walls, sponge and depth after the app changes them. */
  uploadStatic() {
    const gl = this.gl, n = RT_TX * RT_TY;
    const data = this._staticData || (this._staticData = new Float32Array(n * 4));
    for (let k = 0; k < n; k++) {
      data[k * 4] = this.wall[k];
      data[k * 4 + 1] = this.sponge[k];
      data[k * 4 + 2] = this.speed2[k];
    }
    gl.bindTexture(gl.TEXTURE_2D, this.staticTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, RT_TX, RT_TY, gl.RGBA, gl.FLOAT, data);
    // Water that is now inside a wall stops, and the wall flag reaches the state.
    if (!this.pMerge) {
      this.pMerge = this._program(`#version 300 es
precision highp float;
uniform highp sampler2D uState;
uniform highp sampler2D uStatic;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, p, 0);
  o = texelFetch(uStatic, p, 0).r > 0.5 ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(s.rgb, 0.0);
}`);
    }
    if (!this.state) return;
    gl.useProgram(this.pMerge.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.stateFbo[1 - this.cur]);
    gl.viewport(0, 0, RT_TX, RT_TY);
    gl.uniformMatrix3fv(this.pMerge.u.uM, false, this.unit);
    this._bindTex(this.pMerge.u.uState, 0, this.state[this.cur]);
    this._bindTex(this.pMerge.u.uStatic, 1, this.staticTex);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.cur = 1 - this.cur;
  }

  _bindTex(loc, unit, tex) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(loc, unit);
  }

  /** Calm water: every wave and the averaged intensity go back to zero. */
  clear() {
    const gl = this.gl;
    for (let i = 0; i < 2; i++) {
      gl.useProgram(this.pClear.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.stateFbo[i]);
      gl.viewport(0, 0, RT_TX, RT_TY);
      gl.uniformMatrix3fv(this.pClear.u.uM, false, this.unit);
      this._bindTex(this.pClear.u.uStatic, 1, this.staticTex);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  /** One time step. `srcs` holds the forcing this step: [{x, y, v, kind}] in visible-grid cells. */
  step(srcs) {
    const gl = this.gl, P = this.pStep;
    const n = Math.min(srcs.length, RT_MAX_SRC);
    for (let i = 0; i < n; i++) {
      const s = srcs[i];
      this.srcBuf[i * 4] = s.x + RT_SPONGE;
      this.srcBuf[i * 4 + 1] = s.y + RT_SPONGE;
      this.srcBuf[i * 4 + 2] = s.v;
      this.srcBuf[i * 4 + 3] = s.kind;
    }
    gl.useProgram(P.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.stateFbo[1 - this.cur]);
    gl.viewport(0, 0, RT_TX, RT_TY);
    gl.uniformMatrix3fv(P.u.uM, false, this.unit);
    this._bindTex(P.u.uState, 0, this.state[this.cur]);
    this._bindTex(P.u.uStatic, 1, this.staticTex);
    gl.uniform1f(P.u.uC2, RT_COURANT * RT_COURANT);
    gl.uniform1f(P.u.uDamp, this.damp);
    gl.uniform1f(P.u.uIntK, RT_INT_ALPHA);
    gl.uniform1i(P.u.uNSrc, n);
    gl.uniform4fv(P.u.uSrc, this.srcBuf);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.cur = 1 - this.cur;
    this.time += RT_DT;
    this.steps++;
  }

  /** Draws the tank. `m` maps the unit square (tank) to clip space (3×3, column-major). */
  render(m, cssW, cssH, pxW, pxH) {
    const gl = this.gl;
    const C = this.pColor;
    gl.useProgram(C.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.colorFbo);
    gl.viewport(0, 0, RT_NX, RT_NY);
    gl.uniformMatrix3fv(C.u.uM, false, this.unit);
    this._bindTex(C.u.uState, 0, this.state[this.cur]);
    this._bindTex(C.u.uStatic, 1, this.staticTex);
    gl.uniform1i(C.u.uView, this.view);
    gl.uniform1f(C.u.uGain, this.gain);
    gl.uniform1f(C.u.uIGain, this.igain);
    gl.uniform1f(C.u.uShade, this.shade);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, pxW, pxH);
    gl.clearColor(0.02, 0.05, 0.08, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const B = this.pBlit;
    gl.useProgram(B.p);
    gl.uniformMatrix3fv(B.u.uM, false, m);
    this._bindTex(B.u.uTex, 0, this.colorTex);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  _probePass(fbo, pts, x, w) {
    const gl = this.gl, P = this.pProbe;
    const n = Math.min(pts.length, RT_MAX_PROBES);
    for (let i = 0; i < n; i++) { this.probeBuf[i * 2] = pts[i][0]; this.probeBuf[i * 2 + 1] = pts[i][1]; }
    gl.useProgram(P.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(x, 0, w, 1);
    gl.uniformMatrix3fv(P.u.uM, false, this.unit);
    this._bindTex(P.u.uState, 0, this.state[this.cur]);
    gl.uniform2fv(P.u.uPts, this.probeBuf);
    gl.uniform1i(P.u.uBase, x);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Writes the height at `pt` into slot `i` of the ear's trace strip (once per step). */
  trace(pt, i) { this._probePass(this.traceFbo, [pt], i, 1); }

  /** Asks for the field at up to 64 points; `cb` gets [{u, I}] a frame or two later. */
  probe(pts, cb) {
    if (!pts.length) return;
    this._probePass(this.probeFbo, pts, 0, pts.length);
    this._readAsync(this.probeFbo, pts.length, (arr) => {
      const out = [];
      for (let i = 0; i < pts.length; i++) out.push({ u: arr[i * 4], I: arr[i * 4 + 1] });
      cb(out);
    });
  }
  /** Reads `count` trace slots starting at 0 (async). */
  readTrace(count, cb) {
    if (!count) return;
    this._readAsync(this.traceFbo, count, (arr) => {
      const out = new Float32Array(count);
      for (let i = 0; i < count; i++) out[i] = arr[i * 4];
      cb(out);
    });
  }

  _readAsync(fbo, w, cb) {
    const gl = this.gl;
    const bytes = w * 4 * (this.fmt.half ? 2 : 4);
    const pbo = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.readPixels(0, 0, w, 1, gl.RGBA, this.fmt.read, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    this._reads.push({ pbo, sync, w, cb, age: 0 });
  }
  /** Call once a frame: hands finished readbacks to their callbacks. */
  poll() {
    const gl = this.gl;
    const keep = [];
    for (const r of this._reads) {
      r.age++;
      const st = gl.clientWaitSync(r.sync, 0, 0);
      if (st === gl.TIMEOUT_EXPIRED && r.age < 8) { keep.push(r); continue; }
      gl.deleteSync(r.sync);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, r.pbo);
      let arr;
      if (this.fmt.half) {
        const h = new Uint16Array(r.w * 4);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, h);
        arr = new Float32Array(h.length);
        for (let i = 0; i < h.length; i++) arr[i] = rtHalf(h[i]);
      } else {
        arr = new Float32Array(r.w * 4);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, arr);
      }
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteBuffer(r.pbo);
      r.cb(arr);
    }
    this._reads = keep;
  }
}

function rtHalf(h) {
  const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
  if (e === 0) return s * Math.pow(2, -14) * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * Math.pow(2, e - 15) * (1 + f / 1024);
}
