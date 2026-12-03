/* Continental Drift — paints the map picture (two pixels per cell, heights
   blended between cells, hillshade, plate tints, boundary lines) off the page's
   thread, so drawing a fresh picture never holds up dragging or panning. The
   page sends a copy of the latest heights and owners; the pixels come back in
   a buffer the page hands round again next time. */
const RES = 2, W = 360 * RES, H = 180 * RES, UP = 2, RW = W * UP, RH = H * UP;
const hRel = new Float32Array(RW * RH);
function hueRGB(h) { const k = (n) => { const x = (n + h / 60) % 6; return 1 - Math.max(0, Math.min(1, Math.min(x, 4 - x))); }; return [k(5) * 255, k(3) * 255, k(1) * 255]; }
const BCOL = [null, [255, 224, 102], [255, 95, 109], [255, 159, 67], [199, 155, 255]];

/* ---------------- Colour ---------------- */
const STOPS = [[-11, '#040b1e'], [-7.5, '#081a40'], [-5.5, '#0f2b5c'], [-4, '#18427f'], [-2.5, '#24619f'], [-1, '#3b8cc0'], [-0.15, '#6cc0dc'], [-0.001, '#9edbe6'],
  [0, '#4f8a4a'], [0.25, '#5f9a52'], [0.7, '#93a660'], [1.3, '#b9a067'], [2.2, '#a07a52'], [3.2, '#85664f'], [4.3, '#9c948c'], [5.4, '#e4e4e2'], [8, '#ffffff']];
const LUT_MIN = -11, LUT_MAX = 8, LUT_N = 2048;
const LUT = new Uint8Array(LUT_N * 3);
(function () {
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const st = STOPS.map(([h, c]) => [h, hex(c)]);
  for (let k = 0; k < LUT_N; k++) {
    const h = LUT_MIN + (LUT_MAX - LUT_MIN) * k / (LUT_N - 1);
    let a = 0; while (a < st.length - 2 && st[a + 1][0] <= h) a++;
    const [h0, c0] = st[a], [h1, c1] = st[a + 1];
    const u = Math.max(0, Math.min(1, (h - h0) / (h1 - h0)));
    for (let ch = 0; ch < 3; ch++) LUT[k * 3 + ch] = Math.round(c0[ch] + (c1[ch] - c0[ch]) * u);
  }
})();
// Heights are smoothed between cells with a cubic B-spline, so a coast that
// runs diagonally across the grid comes out as a curve, not a staircase of
// cells. Smoothing alone would sink one-cell islands and close one-cell
// straits, so first any cell the smoothing would carry across the sea level is
// nudged so that it stays land (or sea) at its centre.
function cr(t) { const s = 1 - t, t2 = t * t, t3 = t2 * t; return [s * s * s / 6, (3 * t3 - 6 * t2 + 4) / 6, (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, t3 / 6]; }
const eD = new Float32Array(W * H);
// per picture column: the four cells across and their weights (rows likewise)
const XI = new Int32Array(RW * 4), XW = new Float32Array(RW * 4);
for (let X = 0; X < RW; X++) {
  const u = (X + 0.5) / UP - 0.5, i = Math.floor(u), w = cr(u - i);
  for (let k = 0; k < 4; k++) { XI[X * 4 + k] = ((i - 1 + k) % W + W) % W; XW[X * 4 + k] = w[k]; }
}
const YI = new Int32Array(RH * 4), YW = new Float32Array(RH * 4), POLAR = new Float32Array(RH);
for (let Y = 0; Y < RH; Y++) {
  const v = (Y + 0.5) / UP - 0.5, j = Math.floor(v), w = cr(v - j);
  for (let k = 0; k < 4; k++) { YI[Y * 4 + k] = Math.max(0, Math.min(H - 1, j - 1 + k)); YW[Y * 4 + k] = w[k]; }
  const lat = Math.abs(90 - (Y + 0.5) * 180 / RH);
  POLAR[Y] = lat > 64 ? Math.min(1, (lat - 64) / 8) * 0.85 : 0;
}
const rowsX = new Float32Array(H * RW);   // heights blended across, cell rows by picture columns
const TR = new Float32Array(64), TG = new Float32Array(64), TB = new Float32Array(64);
const LUT_K = (LUT_N - 1) / (LUT_MAX - LUT_MIN);
function paint(m, buf32) {
  const e = m.elev, sea = m.sea, own = m.owner, bt = m.btype;
  // 1. heights relative to the sea: keep small islands and straits, then
  //    smooth across and down
  for (let j = 0; j < H; j++) {
    const ju = j > 0 ? j - 1 : 0, jd = j < H - 1 ? j + 1 : H - 1;
    for (let i = 0; i < W; i++) {
      const c = j * W + i, h = e[c] - sea;
      const il = i ? i - 1 : W - 1, ir = i < W - 1 ? i + 1 : 0;
      // the smoothed height at this cell's centre: weights 1/6, 4/6, 1/6 each way
      const u = ju * W, m = j * W, d = jd * W;
      const sm = (e[u + il] + 4 * e[u + i] + e[u + ir] + 4 * (e[m + il] + 4 * h + 4 * sea + e[m + ir]) + e[d + il] + 4 * e[d + i] + e[d + ir]) / 36 - sea;
      let v = e[c];
      if ((h > 0) !== (sm > 0)) {
        // only one-cell-thin things: other side on both sides in a direction, or on three sides
        const land = h > 0, o = (k) => (e[k] - sea > 0) !== land;
        const L = o(m + il), R = o(m + ir), U = j > 0 && o(u + i), D = j < H - 1 && o(d + i);
        if ((L && R) || (U && D) || L + R + U + D >= 3) v += land ? (0.08 - sm) * 2.25 : -(sm + 0.08) * 2.25;   // 36/16: the cell's own weight
      }
      eD[c] = v;
    }
  }
  const ed = eD;
  for (let j = 0; j < H; j++) {
    const r = j * W, o = j * RW;
    for (let X = 0; X < RW; X++) {
      const q = X * 4;
      rowsX[o + X] = ed[r + XI[q]] * XW[q] + ed[r + XI[q + 1]] * XW[q + 1] + ed[r + XI[q + 2]] * XW[q + 2] + ed[r + XI[q + 3]] * XW[q + 3];
    }
  }
  for (let Y = 0; Y < RH; Y++) {
    const q = Y * 4, o = Y * RW;
    const a0 = YI[q] * RW, a1 = YI[q + 1] * RW, a2 = YI[q + 2] * RW, a3 = YI[q + 3] * RW;
    const w0 = YW[q], w1 = YW[q + 1], w2 = YW[q + 2], w3 = YW[q + 3];
    for (let X = 0; X < RW; X++) hRel[o + X] = rowsX[a0 + X] * w0 + rowsX[a1 + X] * w1 + rowsX[a2 + X] * w2 + rowsX[a3 + X] * w3 - sea;
  }
  const tint = !!m.tint, bound = !!m.bound;
  const nP = Math.min(64, m.hues.length);
  for (let k = 0; k < nP; k++) { const t = hueRGB(m.hues[k]); TR[k] = t[0] * 0.32; TG[k] = t[1] * 0.32; TB[k] = t[2] * 0.32; }
  // 2. colour by height, hillshade (light from the north-west, slopes taken
  //    over one cell), plate tint, boundary lines
  const S = UP;
  for (let Y = 0; Y < RH; Y++) {
    const polar = POLAR[Y], o = Y * RW;
    const ou = Math.max(0, Y - S) * RW, od = Math.min(RH - 1, Y + S) * RW;
    const crow = (Y >> 1) * W, cdown = (Y >> 1) < H - 1 ? W : 0, yEdge = (Y & 1) === 1;
    for (let X = 0; X < RW; X++) {
      const k = o + X, h = hRel[k];
      let xl = X - S; if (xl < 0) xl += RW;
      let xr = X + S; if (xr >= RW) xr -= RW;
      let li = Math.round((h - LUT_MIN) * LUT_K); li = li < 0 ? 0 : li >= LUT_N ? LUT_N - 1 : li;
      const sl = -(hRel[o + xr] - hRel[o + xl]) + (hRel[od + X] - hRel[ou + X]);
      let sh = h > 0 ? sl * 0.55 : sl * 0.12;
      const lim = h > 0 ? 0.45 : 0.2;
      sh = 1 + (sh > lim ? lim : sh < -lim ? -lim : sh);
      let r = LUT[li * 3] * sh, g = LUT[li * 3 + 1] * sh, b = LUT[li * 3 + 2] * sh;
      if (polar > 0 && h > 0) { r += (236 - r) * polar; g += (242 - g) * polar; b += (246 - b) * polar; }
      const ci = X >> 1, c = crow + ci, p = own[c];
      if (tint && p >= 0 && p < nP) { r = r * 0.68 + TR[p]; g = g * 0.68 + TG[p]; b = b * 0.68 + TB[p]; }
      if (bound && bt[c]) {
        // draw the edge itself: only pixels on the side touching another plate
        const right = crow + (ci + 1 === W ? 0 : ci + 1);
        if (((X & 1) && own[right] !== p) || (yEdge && own[c + cdown] !== p)) { const bc = BCOL[bt[c]]; r = bc[0]; g = bc[1]; b = bc[2]; }
      }
      buf32[k] = 0xff000000 | ((b > 255 ? 255 : b) << 16) | ((g > 255 ? 255 : g) << 8) | (r > 255 ? 255 : r);
    }
  }
}

onmessage = (e) => {
  const m = e.data;
  const out = m.out && m.out.byteLength === RW * RH * 4 ? m.out : new ArrayBuffer(RW * RH * 4);
  const t0 = performance.now();
  paint(m, new Uint32Array(out));
  postMessage({ out, ms: performance.now() - t0, id: m.id }, [out]);
};
