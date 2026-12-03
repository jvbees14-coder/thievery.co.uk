/* Continental Drift — the simulation.

   The surface is a 1-degree grid over the whole sphere (360 x 180 cells, each
   about 111 km across at the equator). Every cell belongs to one plate.

   A plate is a rigid cap of lithosphere that rotates about an axis through the
   centre of the Earth (its Euler pole), the way real plates do. Each plate
   keeps its own copy of the crust in its own frame (its "local" grid), plus a
   rotation that says where that frame is right now. Moving a plate is then
   just turning its rotation; its crust is never resampled, so nothing blurs.

   Every step the world grid is rebuilt from the plates:
     - a cell that one plate covers belongs to it;
     - a cell that two plates cover is a convergent boundary: the more buoyant
       crust stays on top. Old dense ocean floor sinks (subduction: a trench on
       the ocean side, a volcanic arc on the other); continent meeting continent
       is too light to sink, so it crumples and thickens (mountains);
     - a cell that no plate covers is a gap opening between plates: hot mantle
       wells up and freezes into new ocean floor (a ridge).
   Then isostasy turns crust into height, erosion wears land down and carries
   it to the sea, the sea finds its level, faults store and release strain, and
   hotspots fixed in the mantle burn through whatever plate passes over them.

   Units: km, Myr, so km/Myr = mm/yr; 10 km/Myr = 1 cm/yr. */
(function (root) {
'use strict';

const W = 360, H = 180, N = W * H;
const R_KM = 6371;
const CELL_KM = 2 * Math.PI * R_KM / W;          // ~111 km
const CELL_RAD = 2 * Math.PI / W;
const DEG = Math.PI / 180;
const MAX_PLATES = 40;

/* ---------------- Grid geometry ---------------- */
const VX = new Float32Array(N), VY = new Float32Array(N), VZ = new Float32Array(N);
const LATC = new Float32Array(N), LONC = new Float32Array(N), AREA = new Float32Array(N);
const ROWLAT = new Float32Array(H), ROWCOS = new Float32Array(H);
for (let j = 0; j < H; j++) {
  const lat = 90 - (j + 0.5) * 180 / H;
  ROWLAT[j] = lat; ROWCOS[j] = Math.cos(lat * DEG);
  for (let i = 0; i < W; i++) {
    const lon = -180 + (i + 0.5) * 360 / W, c = j * W + i;
    const cl = Math.cos(lat * DEG);
    VX[c] = cl * Math.cos(lon * DEG); VY[c] = cl * Math.sin(lon * DEG); VZ[c] = Math.sin(lat * DEG);
    LATC[c] = lat; LONC[c] = lon; AREA[c] = cl;
  }
}
// Rows near the poles are so narrow that a plate crosses many cells of them in
// one step; those rows test every plate instead of only the neighbours'.
const ROWWIDE = new Uint8Array(H);
for (let j = 0; j < H; j++) ROWWIDE[j] = ROWCOS[j] < 0.3 ? 1 : 0;

function cellOf(x, y, z) {
  const lat = Math.asin(z > 1 ? 1 : z < -1 ? -1 : z);
  let i = Math.floor((Math.atan2(y, x) + Math.PI) * (W / (2 * Math.PI)));
  if (i >= W) i -= W; else if (i < 0) i += W;
  let j = Math.floor((Math.PI / 2 - lat) * (H / Math.PI));
  if (j >= H) j = H - 1; else if (j < 0) j = 0;
  return j * W + i;
}
const cellLL = (lat, lon) => cellOf(Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG));
function vecLL(lat, lon) { const c = Math.cos(lat * DEG); return [c * Math.cos(lon * DEG), c * Math.sin(lon * DEG), Math.sin(lat * DEG)]; }
function llVec(v) { return [Math.asin(Math.max(-1, Math.min(1, v[2]))) / DEG, Math.atan2(v[1], v[0]) / DEG]; }

/* ---------------- Vectors and quaternions ---------------- */
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];

const qmul = (a, b) => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];
const qconj = (q) => [q[0], -q[1], -q[2], -q[3]];
function qnorm(q) { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; }
function qaxis(axis, ang) { const a = norm(axis), s = Math.sin(ang / 2); return [Math.cos(ang / 2), a[0] * s, a[1] * s, a[2] * s]; }
function qrot(q, v) { const p = qmul(qmul(q, [0, v[0], v[1], v[2]]), qconj(q)); return [p[1], p[2], p[3]]; }
function qslerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) { b = b.map(x => -x); d = -d; }
  if (d > 0.9995) return qnorm(a.map((x, k) => x + (b[k] - x) * t));
  const th = Math.acos(d), s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  return a.map((x, k) => x * wa + b[k] * wb);
}
/** Rotation that carries unit vector a onto unit vector b along the great circle. */
function qbetween(a, b) {
  const c = cross(a, b), d = dot(a, b);
  if (d < -0.999999) { const o = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; return qaxis(cross(a, o), Math.PI); }
  return qnorm([1 + d, c[0], c[1], c[2]]);
}
function qmat(q) {
  const [w, x, y, z] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
          2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
          2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
}
/** Angular velocity (rad/Myr, world frame) that takes q0 to q1 in dt. */
function omegaBetween(q0, q1, dt) {
  let d = qmul(q1, qconj(q0));
  if (d[0] < 0) d = d.map(x => -x);
  const s = Math.hypot(d[1], d[2], d[3]);
  if (s < 1e-12 || dt <= 0) return [0, 0, 0];
  const ang = 2 * Math.atan2(s, d[0]);
  return [d[1] / s * ang / dt, d[2] / s * ang / dt, d[3] / s * ang / dt];
}
/** Euler pole (lat, lon in degrees, rate in degrees/Myr) as an angular velocity in rad/Myr. */
function omegaFromPole(lat, lon, degPerMyr) { return scale(vecLL(lat, lon), degPerMyr * DEG); }
function poleOf(w) { const r = len(w); if (r < 1e-12) return null; const [lat, lon] = llVec(scale(w, 1 / r)); return { lat, lon, rate: r / DEG }; }

/* ---------------- Random numbers and noise ---------------- */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
/** Smooth 3D value noise, seeded. Returns a function (x,y,z) -> roughly -1..1. */
function makeNoise(seed) {
  const r = mulberry32(seed), P = new Uint8Array(512), V = new Float32Array(256);
  for (let i = 0; i < 256; i++) { P[i] = i; V[i] = r() * 2 - 1; }
  for (let i = 255; i > 0; i--) { const k = Math.floor(r() * (i + 1)); const t = P[i]; P[i] = P[k]; P[k] = t; }
  for (let i = 0; i < 256; i++) P[i + 256] = P[i];
  const f = (t) => t * t * (3 - 2 * t);
  const h = (i, j, k) => V[P[P[P[i & 255] + (j & 255)] + (k & 255)]];
  return function (x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi, u = f(xf), v = f(yf), w = f(zf);
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(h(xi, yi, zi), h(xi + 1, yi, zi), u), l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
             l(l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
  };
}
function fbm(noise, x, y, z, oct, freq) {
  let s = 0, a = 1, n = 0;
  for (let o = 0; o < oct; o++) { s += a * noise(x * freq, y * freq, z * freq); n += a; a *= 0.5; freq *= 2; }
  return s / n;
}

/* ---------------- Physical constants (simplified) ---------------- */
const P = {
  oceanT: 7,            // new oceanic crust, km thick
  contT: 35,            // typical continental crust, km
  maxT: 80,             // thickest crust allowed
  // Airy isostasy: crust (2.75 g/cc) floating on mantle (3.3) stands out by
  // (1 - 2.75/3.3) ≈ 0.17 of any extra thickness. We use 0.16.
  isoK: 0.16,
  contBase: 0.45,       // height of 35 km continental crust above the ocean reference, km
  // Ocean floor cools, contracts and sinks as it ages: depth ≈ 2.6 + 0.345·√age (Parsons & Sclater 1977).
  ridgeDepth: 2.6, ageK: 0.345, ageCap: 120,
  erodeK: 0.02,         // km of crust per Myr per km² of height (stream-power stand-in)
  slopeK: 0.06,         // gravitational collapse / hillslope transport, per Myr
  arcT: 1.0,            // crust added to a volcanic arc per subducted cell, km
  arcVolc: 0.5,         // volcano height added per subducted cell, km
  arcCont: 0.012,       // arc magma slowly turns ocean crust continental
  volcTau: 12,          // volcanoes sink and erode with this e-folding time, Myr
  volcMax: 9,           // tallest volcano edifice, km (Mauna Kea is ~10 from the sea floor)
  hotRate: 6.5,         // hotspot volcano growth, km/Myr
  trenchDepth: 3.2,     // extra depth of a trench, km
  trenchTau: 3,
  collideDrag: 0.004,   // how fast continental collisions brake the plates
  maxSpeed: 250,        // km/Myr (25 cm/yr: faster than any real plate)
};

/* ---------------- Plates ---------------- */
function makePlate(id, name) {
  return {
    id, name: name || '', alive: true,
    q: [1, 0, 0, 0], M: qmat([1, 0, 0, 0]), Mt: qmat([1, 0, 0, 0]),
    w: [0, 0, 0],          // angular velocity, rad/Myr, world frame
    hue: 0, area: 0, contArea: 0,
    mask: new Uint8Array(N), thick: new Float32Array(N), cont: new Float32Array(N),
    born: new Float32Array(N),           // when this bit of ocean floor formed (Myr)
    vh: new Float32Array(N), vt: new Float32Array(N),   // volcano height vh at time vt; decays lazily
  };
}
function localCell(p, c) {
  const m = p.Mt, x = VX[c], y = VY[c], z = VZ[c];
  return cellOf(m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z);
}
function localOfVec(p, v) { const m = p.Mt; return cellOf(m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]); }
function worldOfLocal(p, li) { const m = p.M, x = VX[li], y = VY[li], z = VZ[li]; return cellOf(m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z); }
function setQ(p, q) { p.q = qnorm(q); p.M = qmat(p.q); p.Mt = qmat(qconj(p.q)); }
/** Surface velocity (km/Myr vector) of plate p at unit vector r. */
function velAt(p, r) { return scale(cross(p.w, r), R_KM); }

/* ---------------- The world ---------------- */
function createWorld(seed) {
  return {
    t: 0, plates: [], seed: seed >>> 0, rng: mulberry32(seed >>> 0),
    owner: new Int16Array(N).fill(-1), lidx: new Int32Array(N),
    elev: new Float32Array(N),           // height above the reference (not above the sea)
    trench: new Float32Array(N), stress: new Float32Array(N), btype: new Uint8Array(N),
    arcAct: new Float32Array(N),         // recent volcanic-arc activity, for drawing volcanoes
    sea: 0, water: 0, seaShiftM: 0, oceanArea0: 1, seaCurve: null,
    hotspots: [], quakes: [], quakeCount: { transform: 0, subduction: 0, collision: 0, ridge: 0 }, biggest: null,
    kinematic: null,                     // function (plate, t) -> quaternion, for history playback
    steps: 0, events: [], version: 0,
    _prevOwner: new Int16Array(N),
  };
}

function oceanDepth(age) {
  // Half-space cooling while young, flattening like the plate model once old (Parsons & Sclater 1977).
  age = Math.max(age, 0);
  if (age < 70) return -(P.ridgeDepth + P.ageK * Math.sqrt(age));
  return -(6.4 - 3.2 * Math.exp(-age / 62.8)) - 0.14;
}
function smooth01(x) { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); }
/** Isostasy: height of a column of crust (km, relative to the reference level). */
function columnHeight(T, f, age, volc) {
  const hc = P.contBase + (T - P.contT) * P.isoK;
  const ho = oceanDepth(age) + (T - P.oceanT) * P.isoK;
  const s = smooth01((f - 0.2) / 0.6);
  const e = s * hc + (1 - s) * ho + volc;
  // Very high ground spreads and collapses under its own weight: a soft ceiling near 9 km.
  return e > 5.5 ? 5.5 + (e - 5.5) * 0.4 : e;
}
function volcNow(p, li, t) { const v = p.vh[li]; return v > 0.001 ? v * Math.exp(-(t - p.vt[li]) / P.volcTau) : 0; }
function addVolc(p, li, t, dh) {
  const v = Math.min(P.volcMax, volcNow(p, li, t) + dh);
  p.vh[li] = v; p.vt[li] = t;
}

function computeElevation(world) {
  const { owner, lidx, elev, trench, plates, t } = world;
  for (let c = 0; c < N; c++) {
    const p = plates[owner[c]];
    if (!p) { elev[c] = -4; continue; }
    const li = lidx[c];
    elev[c] = columnHeight(p.thick[li], p.cont[li], t - p.born[li], volcNow(p, li, t)) - trench[c] * P.trenchDepth;
  }
}

/** Find the sea level that holds the world's fixed volume of water. */
function solveSea(world) {
  if (world.seaCurve) { world.sea = world.seaCurve(world.t) + world.seaShiftM / 1000; return; }
  const e = world.elev, target = world.water + (world.seaShiftM / 1000) * world.oceanArea0;
  let lo = -3, hi = 3;
  for (let it = 0; it < 26; it++) {
    const s = (lo + hi) / 2;
    let v = 0;
    for (let c = 0; c < N; c++) { const d = s - e[c]; if (d > 0) v += d * AREA[c]; }
    if (v > target) hi = s; else lo = s;
  }
  world.sea = (lo + hi) / 2;
}
function waterAt(world, s) {
  const e = world.elev; let v = 0;
  for (let c = 0; c < N; c++) { const d = s - e[c]; if (d > 0) v += d * AREA[c]; }
  return v;
}
/** Fix the water volume so that the sea sits at level s right now. */
function setWaterForSea(world, s) {
  computeElevation(world);
  world.water = waterAt(world, s); world.sea = s;
  let a = 0; for (let c = 0; c < N; c++) if (world.elev[c] < s) a += AREA[c];
  world.oceanArea0 = a;
  solveSea(world);
}
/** Shift the sea by about m metres: melt or grow ice sheets. */
function setSeaShift(world, m) { world.seaShiftM = m; solveSea(world); }

/* ---------------- Building the world grid from the plates ---------------- */
function rebuildOwnership(world) {
  // Used after editing plates directly: every cell goes to the first plate that covers it.
  const { owner, lidx, plates } = world;
  owner.fill(-1);
  for (let c = 0; c < N; c++) {
    for (const p of plates) {
      if (!p.alive) continue;
      const li = localCell(p, c);
      if (p.mask[li]) { owner[c] = p.id; lidx[c] = li; break; }
    }
  }
  fillGaps(world, true);
  updateAreas(world);
}
function updateAreas(world) {
  for (const p of world.plates) { p.area = 0; p.contArea = 0; }
  const { owner, lidx, plates } = world;
  for (let c = 0; c < N; c++) { const p = plates[owner[c]]; if (p) { p.area += AREA[c]; if (p.cont[lidx[c]] > 0.5) p.contArea += AREA[c]; } }
  for (const p of plates) if (p.alive && p.area <= 0) { p.alive = false; world.events.push({ kind: 'plate-gone', plate: p.id, t: world.t }); }
}
function nbrOwnerCount(p, li) {
  const i = li % W, j = (li - i) / W;
  let n = 0;
  for (let dj = -1; dj <= 1; dj++) {
    const jj = j + dj; if (jj < 0 || jj >= H) continue;
    for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      let ii = i + di; if (ii < 0) ii += W; else if (ii >= W) ii -= W;
      if (p.mask[jj * W + ii]) n++;
    }
  }
  return n;
}
/** Copy the average of the neighbouring crust into a hole in a plate's local grid. */
function healHole(p, li) {
  const i = li % W, j = (li - i) / W;
  let n = 0, T = 0, f = 0, b = 0, vh = 0, vt = 0;
  for (let dj = -1; dj <= 1; dj++) {
    const jj = j + dj; if (jj < 0 || jj >= H) continue;
    for (let di = -1; di <= 1; di++) {
      let ii = i + di; if (ii < 0) ii += W; else if (ii >= W) ii -= W;
      const k = jj * W + ii;
      if (k === li || !p.mask[k]) continue;
      n++; T += p.thick[k]; f += p.cont[k]; b += p.born[k]; vh += p.vh[k]; vt += p.vt[k];
    }
  }
  if (!n) return false;
  p.mask[li] = 1; p.thick[li] = T / n; p.cont[li] = f / n; p.born[li] = b / n; p.vh[li] = vh / n; p.vt[li] = vt / n;
  return true;
}
function newOcean(p, li, t) { p.mask[li] = 1; p.thick[li] = P.oceanT; p.cont[li] = 0; p.born[li] = t; p.vh[li] = 0; p.vt[li] = t; }

function fillGaps(world, quiet) {
  const { owner, lidx, plates, t } = world;
  for (let pass = 0; pass < 4; pass++) {
    let left = 0;
    for (let c = 0; c < N; c++) {
      if (owner[c] >= 0) continue;
      // take the plate of a neighbour
      const i = c % W, j = (c - i) / W;
      let pid = -1;
      const nb = [j > 0 ? c - W : -1, j < H - 1 ? c + W : -1, j * W + (i + 1) % W, j * W + (i + W - 1) % W];
      for (const k of nb) if (k >= 0 && owner[k] >= 0 && plates[owner[k]].alive) { pid = owner[k]; break; }
      if (pid < 0) { left++; continue; }
      const p = plates[pid], li = localCell(p, c);
      if (!p.mask[li] && !(nbrOwnerCount(p, li) >= 5 && healHole(p, li))) newOcean(p, li, t);
      owner[c] = pid; lidx[c] = li;
      if (!quiet) world._ridge[c] = 1;
    }
    if (!left) break;
  }
}

/* ---------------- One step ---------------- */
const tmp = {
  claimP: new Int16Array(N * 4), claimL: new Int32Array(N * 4), claimN: new Uint8Array(N),
  dT: new Float32Array(N), ridge: new Uint8Array(N), seenStamp: new Int32Array(MAX_PLATES), stamp: 0,
};

function step(world, dt) {
  const { plates, owner, lidx } = world;
  const t0 = world.t, t1 = t0 + dt;
  world._ridge = tmp.ridge; tmp.ridge.fill(0);

  // 1. Move the plates.
  for (const p of plates) {
    if (!p.alive) continue;
    if (world.kinematic) {
      const q1 = world.kinematic(p, t1);
      if (q1) { p.w = omegaBetween(p.q, q1, dt); setQ(p, q1); continue; }
    }
    const sp = len(p.w) * R_KM;
    if (sp > P.maxSpeed) p.w = scale(p.w, P.maxSpeed / sp);
    const ang = len(p.w) * dt;
    if (ang > 1e-12) setQ(p, qmul(qaxis(p.w, ang), p.q));
  }
  world.t = t1;

  // 2. Which plates cover each cell now?
  const prev = world._prevOwner; prev.set(owner);
  const { claimP, claimL, claimN } = tmp;
  const seenStamp = tmp.seenStamp;
  let stamp = tmp.stamp;
  const nPl = plates.length;
  for (let j = 0; j < H; j++) {
    const wide = ROWWIDE[j];
    for (let i = 0; i < W; i++) {
      const c = j * W + i;
      let n = 0;
      stamp++;
      const x = VX[c], y = VY[c], z = VZ[c];
      const kmax = wide ? nPl : 10;
      for (let k = 0; k < kmax; k++) {
        let pid;
        if (wide) pid = k;
        else if (k === 0) pid = prev[c];
        else {
          const dj = ((k - 1) / 3 | 0) - 1, di = (k - 1) % 3 - 1;
          const jj = j + dj; if (jj < 0 || jj >= H) continue;
          let ii = i + di; if (ii < 0) ii += W; else if (ii >= W) ii -= W;
          pid = prev[jj * W + ii];
        }
        if (pid < 0 || seenStamp[pid] === stamp) continue;
        seenStamp[pid] = stamp;
        const p = plates[pid]; if (!p.alive) continue;
        const m = p.Mt;
        const li = cellOf(m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z);
        if (p.mask[li] && n < 4) { claimP[c * 4 + n] = pid; claimL[c * 4 + n] = li; n++; }
      }
      claimN[c] = n;
    }
  }
  tmp.stamp = stamp;

  // 3. Resolve each cell: one claim, an overlap, or a gap.
  const collide = new Map();   // "a,b" -> cells of continental collision, for braking
  const trench = world.trench, arcAct = world.arcAct;
  const decay = Math.exp(-dt / P.trenchTau);
  for (let c = 0; c < N; c++) { trench[c] *= decay; arcAct[c] *= decay; }
  for (let c = 0; c < N; c++) {
    const n = claimN[c];
    if (n === 0) { owner[c] = -1; continue; }
    if (n === 1) { owner[c] = claimP[c * 4]; lidx[c] = claimL[c * 4]; continue; }
    // Overlap: the most buoyant crust stays on top. Continents float; among ocean
    // floors the younger (warmer, lighter) one wins and the older one sinks.
    let best = -1, bestB = -1e9;
    for (let k = 0; k < n; k++) {
      const p = plates[claimP[c * 4 + k]], li = claimL[c * 4 + k];
      const f = p.cont[li];
      const b = f * 3 - (f < 0.5 ? Math.min(t1 - p.born[li], 200) / 150 : 0) + (p.id === prev[c] ? 0.25 : 0);
      if (b > bestB) { bestB = b; best = k; }
    }
    const wp = plates[claimP[c * 4 + best]], wl = claimL[c * 4 + best];
    owner[c] = wp.id; lidx[c] = wl;
    const r = [VX[c], VY[c], VZ[c]];
    for (let k = 0; k < n; k++) {
      if (k === best) continue;
      const lp = plates[claimP[c * 4 + k]], ll = claimL[c * 4 + k];
      const vrel = sub(velAt(lp, r), velAt(wp, r));
      const sp = len(vrel);
      const d = sp > 1e-6 ? scale(vrel, 1 / sp) : [0, 0, 0];
      if (lp.cont[ll] > 0.5 && wp.cont[wl] > 0.3) {
        // Continental collision: too light to sink, the crust stacks up.
        const T = lp.thick[ll] * 0.85;
        depositCrust(world, wp, r, d, T);
        const key = lp.id < wp.id ? lp.id + ',' + wp.id : wp.id + ',' + lp.id;
        collide.set(key, (collide.get(key) || 0) + 1);
        world.btype[c] = 3;
      } else {
        // Subduction. Any continental fraction scrapes off onto the overriding plate.
        if (lp.cont[ll] > 0.05) depositCrust(world, wp, r, d, lp.thick[ll] * lp.cont[ll] * 0.8);
        if (sp > 4) {
          const back = cellOf(r[0] - d[0] * CELL_RAD * 1.2, r[1] - d[1] * CELL_RAD * 1.2, r[2] - d[2] * CELL_RAD * 1.2);
          if (owner[back] !== wp.id) trench[back] = Math.min(1.2, trench[back] + 0.6);
          // The slab dehydrates at ~100 km depth: melt rises ~150-300 km behind the trench.
          const ac = cellOf(r[0] + d[0] * CELL_RAD * 2.2, r[1] + d[1] * CELL_RAD * 2.2, r[2] + d[2] * CELL_RAD * 2.2);
          const ap = plates[owner[ac]] && owner[ac] === wp.id ? wp : null;
          if (ap) {
            const al = lidx[ac];
            ap.thick[al] = Math.min(P.maxT, ap.thick[al] + P.arcT);
            ap.cont[al] = Math.min(1, ap.cont[al] + P.arcCont);
            addVolc(ap, al, t1, P.arcVolc);
            arcAct[ac] = Math.min(1, arcAct[ac] + 0.5);
          }
          world.btype[c] = 2;
        }
      }
      lp.mask[ll] = 0;
    }
  }
  // Gaps open between diverging plates: new ocean floor.
  fillGaps(world, false);
  // Rifted continental margins thin and subside.
  for (let c = 0; c < N; c++) {
    if (!tmp.ridge[c]) continue;
    const i = c % W, j = (c - i) / W;
    for (const k of [j > 0 ? c - W : -1, j < H - 1 ? c + W : -1, j * W + (i + 1) % W, j * W + (i + W - 1) % W]) {
      if (k < 0 || tmp.ridge[k]) continue;
      const p = plates[owner[k]]; if (!p) continue;
      const li = lidx[k];
      if (p.cont[li] > 0.3 && p.thick[li] > 24) p.thick[li] -= 0.6;
    }
  }

  // 4. Collisions brake the plates (the Himalaya slowed India from ~15 to ~5 cm/yr).
  if (!world.kinematic) {
    for (const [key, cnt] of collide) {
      const [a, b] = key.split(',').map(Number);
      const pa = plates[a], pb = plates[b];
      const f = Math.min(0.5, cnt * P.collideDrag * dt);
      const rel = sub(pa.w, pb.w);
      const ta = pa.area + pb.area || 1;
      pa.w = sub(pa.w, scale(rel, f * pb.area / ta));
      pb.w = add(pb.w, scale(rel, f * pa.area / ta));
    }
  }

  // 5. Hotspots: plumes fixed in the mantle build volcanoes on whatever passes over.
  for (const h of world.hotspots) {
    const c = h.cell, p = plates[owner[c]];
    if (!p) continue;
    addVolc(p, lidx[c], t1, P.hotRate * dt);
    const i = c % W, j = (c - i) / W;
    for (const k of [j > 0 ? c - W : c, j < H - 1 ? c + W : c, j * W + (i + 1) % W, j * W + (i + W - 1) % W]) {
      const q = plates[owner[k]]; if (q) addVolc(q, lidx[k], t1, P.hotRate * dt * 0.35);
    }
  }

  // 6. Heights, erosion, sea level.
  computeElevation(world);
  erode(world, dt);
  if (world.steps % 6 === 0) solveSea(world);
  // 7. Faults: classify boundaries, load them with strain, release earthquakes.
  boundaries(world, dt);
  world.steps++;
  if (world.steps % 4 === 0) updateAreas(world);
  world.version++;
}

/** Thickened crust from a collision or scraped-off sediment, spread a little inland. */
function depositCrust(world, wp, r, d, T) {
  const { owner, lidx } = world;
  // Shortening thickens a belt a few hundred km wide, not one line of cells.
  const share = [0.26, 0.24, 0.2, 0.17, 0.13];
  for (let s = 0; s < 5; s++) {
    const k = s * 0.9;
    const c = cellOf(r[0] + d[0] * CELL_RAD * k, r[1] + d[1] * CELL_RAD * k, r[2] + d[2] * CELL_RAD * k);
    if (owner[c] !== wp.id) continue;
    const li = lidx[c];
    const old = wp.thick[li], add = T * share[s];
    const nt = Math.min(P.maxT, old + add);
    wp.cont[li] = Math.min(1, (wp.cont[li] * old + add) / Math.max(nt, 1e-3));
    wp.thick[li] = nt;
  }
}

/* Erosion: land loses crust in proportion to height squared (steep, high ground
   erodes fast) and the debris goes downhill, ending up on the shelf. Because
   crust floats, removing 1 km from the top only lowers a mountain ~0.16 km:
   the root rises to replace it, which is why old ranges take so long to go. */
function erode(world, dt) {
  const { elev, owner, lidx, plates, sea } = world;
  const dT = tmp.dT; dT.fill(0);
  for (let c = 0; c < N; c++) {
    const h = elev[c] - sea;
    if (h <= 0) continue;
    const i = c % W, j = (c - i) / W;
    let low = -1, le = elev[c];
    for (let dj = -1; dj <= 1; dj++) {
      const jj = j + dj; if (jj < 0 || jj >= H) continue;
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        let ii = i + di; if (ii < 0) ii += W; else if (ii >= W) ii -= W;
        const k = jj * W + ii;
        if (elev[k] < le) { le = elev[k]; low = k; }
      }
    }
    const p = plates[owner[c]]; if (!p) continue;
    const T = p.thick[lidx[c]];
    // Rivers cut down only to sea level (their base level), and slopes only move
    // material down to the shore; lowlands near the sea barely erode at all.
    const he = Math.max(0, h - 0.25);
    let a = (P.erodeK * he * he + (low >= 0 ? P.slopeK * Math.max(0, elev[c] - Math.max(le, sea + 0.25)) : 0)) * dt;
    a = Math.min(a, Math.max(0, (T - 22) * 0.3));
    if (a <= 0) continue;
    dT[c] -= a;
    if (low >= 0) dT[low] += a * (elev[low] > sea ? 0.85 : 0.5);   // some of what reaches the sea is carried off to the deep ocean
  }
  for (let c = 0; c < N; c++) {
    const d = dT[c]; if (d === 0) continue;
    const p = plates[owner[c]]; if (!p) continue;
    const li = lidx[c], old = p.thick[li];
    const nt = Math.max(1, Math.min(P.maxT, old + d));
    if (d > 0 && p.cont[li] < 0.6) p.cont[li] = Math.min(0.6, (p.cont[li] * old + 0.65 * d) / nt);   // sediment wedges are part-continental
    p.thick[li] = nt;
  }
}

/* Boundaries. Each edge between two plates is divergent, convergent or a
   transform, from the plates' relative motion across it. Strain builds with
   the motion and is let go in earthquakes. One marker stands for a real
   quake of that size; the many small ones in between are not drawn. */
const BT = { none: 0, ridge: 1, subduction: 2, collision: 3, transform: 4 };
function boundaries(world, dt) {
  const { owner, plates, btype, stress, rng } = world;
  const bt = btype;
  let total = 0, cells = 0;
  for (let c = 0; c < N; c++) {
    const a = owner[c];
    const i = c % W, j = (c - i) / W;
    const right = j * W + (i + 1) % W, down = j < H - 1 ? c + W : -1;
    let nb = -1, nrm = null;
    if (owner[right] !== a) { nb = owner[right]; nrm = [-Math.sin(LONC[c] * DEG), Math.cos(LONC[c] * DEG), 0]; }
    else if (down >= 0 && owner[down] !== a) { nb = owner[down]; const la = LATC[c] * DEG, lo = LONC[c] * DEG; nrm = [Math.sin(la) * Math.cos(lo), Math.sin(la) * Math.sin(lo), -Math.cos(la)]; }
    if (nb < 0 || !plates[a] || !plates[nb]) { bt[c] = 0; stress[c] = 0; continue; }
    const nc = owner[right] !== a ? right : down;
    const r = [VX[c], VY[c], VZ[c]];
    const vrel = sub(velAt(plates[nb], r), velAt(plates[a], r));   // neighbour relative to this cell's plate
    const vn = dot(vrel, nrm), vt = Math.abs(len(vrel) ** 2 - vn * vn) ** 0.5;
    let type;
    if (vt > 1.6 * Math.abs(vn)) type = BT.transform;
    else if (vn > 0) type = BT.ridge;
    else {
      const pa = plates[a], pb = plates[nb];
      type = pa.cont[world.lidx[c]] > 0.5 && pb.cont[world.lidx[nc]] > 0.5 ? BT.collision : BT.subduction;
    }
    bt[c] = type;
    const rate = len(vrel);
    stress[c] += rate * dt;
    total += rate; cells++;
  }
  // Release: aim for a few drawn quakes per million years, the biggest where plates move fastest.
  world._bcells = cells;
  if (!cells) return;
  const mean = total / cells;
  const thr = mean * 14;          // Myr of loading before a typical patch slips (drawn quakes only)
  const tries = Math.max(1, Math.round(cells * dt / 6));
  for (let k = 0; k < tries; k++) {
    const c = Math.floor(rng() * N);
    if (!bt[c] || stress[c] < thr * (0.6 + rng() * 0.8)) continue;
    // The rupture runs along the boundary through neighbours that are also loaded.
    const q = [c], seenR = new Set([c]);
    let n = 0;
    while (q.length && n < 40) {
      const x = q.shift(); n++;
      stress[x] *= 0.1;
      const i = x % W, j = (x - i) / W;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = j + dj; if (jj < 0 || jj >= H) continue;
        for (let di = -1; di <= 1; di++) {
          let ii = i + di; if (ii < 0) ii += W; else if (ii >= W) ii -= W;
          const y = jj * W + ii;
          if (seenR.has(y) || !bt[y]) continue;
          seenR.add(y);
          if (stress[y] > thr * 0.45 && bt[y] === bt[c]) q.push(y);
        }
      }
    }
    const type = bt[c];
    // Rupture length → magnitude (Wells & Coppersmith 1994: M = 5.08 + 1.16 log10 L).
    // Megathrusts rupture wide as well as long, so they run bigger.
    const L = n * CELL_KM * 0.35 * (0.7 + rng() * 0.6);
    let M = 5.08 + 1.16 * Math.log10(L);
    if (type === BT.subduction) M += 0.45;
    if (type === BT.ridge) M -= 1.0;
    M = Math.min(9.5, Math.round(M * 10) / 10);
    const name = type === BT.transform ? 'transform' : type === BT.subduction ? 'subduction' : type === BT.collision ? 'collision' : 'ridge';
    const qk = { cell: c, lat: LATC[c], lon: LONC[c], M, type: name, t: world.t, len: n };
    world.quakes.push(qk);
    world.quakeCount[name]++;
    if (!world.biggest || M > world.biggest.M) world.biggest = qk;
  }
  if (world.quakes.length > 200) world.quakes.splice(0, world.quakes.length - 200);
}

/* ---------------- Editing: push, split, hotspots ---------------- */
/** Set plate p moving so the surface point r goes in tangent direction d at speed (km/Myr). */
function pushPlate(world, pid, r, d, speed) {
  const p = world.plates[pid]; if (!p) return;
  const dd = norm(sub(d, scale(r, dot(d, r))));
  p.w = scale(cross(r, dd), Math.min(speed, P.maxSpeed) / R_KM);
}
function stopPlate(world, pid) { const p = world.plates[pid]; if (p) p.w = [0, 0, 0]; }

/** Split the plate under the line a→b (unit vectors). Returns the new plate, or an error string. */
function splitPlate(world, a, b, spreadKmMyr) {
  const { owner, plates } = world;
  const mid = norm(add(a, b));
  const pid = owner[cellOf(mid[0], mid[1], mid[2])];
  const p = plates[pid];
  if (!p) return 'There is no plate there.';
  if (plates.filter(x => x.alive).length >= MAX_PLATES - 1) return 'That is as many plates as this world can hold.';
  const nrm = norm(cross(a, b));
  if (len(cross(a, b)) < 1e-4) return 'Draw a longer line.';
  // Walk along the great circle both ways from the middle until we leave the plate.
  const barrier = new Uint8Array(N);
  const stepA = CELL_RAD * 0.3;
  for (const dir of [1, -1]) {
    for (let s = 0; s < Math.PI / stepA; s++) {
      const ang = dir * s * stepA;
      const q = qaxis(nrm, ang);
      const v = qrot(q, mid);
      const c = cellOf(v[0], v[1], v[2]);
      if (owner[c] !== pid) break;
      barrier[c] = 1;
    }
  }
  // Seed on the positive side next to the middle, flood fill without crossing the line.
  const side = (c) => VX[c] * nrm[0] + VY[c] * nrm[1] + VZ[c] * nrm[2];
  let seed = -1;
  for (let k = 1; k < 6 && seed < 0; k++) {
    const v = norm(add(mid, scale(nrm, CELL_RAD * k)));
    const c = cellOf(v[0], v[1], v[2]);
    if (owner[c] === pid && !barrier[c]) seed = c;
  }
  if (seed < 0) return 'Draw the line across a plate.';
  const inNew = new Uint8Array(N);
  const stack = [seed]; inNew[seed] = 1;
  let count = 0;
  while (stack.length) {
    const c = stack.pop(); count++;
    const i = c % W, j = (c - i) / W;
    for (const k of [j > 0 ? c - W : -1, j < H - 1 ? c + W : -1, j * W + (i + 1) % W, j * W + (i + W - 1) % W]) {
      if (k < 0 || inNew[k] || barrier[k] || owner[k] !== pid) continue;
      inNew[k] = 1; stack.push(k);
    }
  }
  for (let c = 0; c < N; c++) if (barrier[c] && side(c) > 0) { inNew[c] = 1; count++; }
  let total = 0; for (let c = 0; c < N; c++) if (owner[c] === pid) total++;
  if (count < 6 || total - count < 6) return 'That line doesn’t cut the plate in two. Draw it right across.';
  const np = makePlate(plates.length, p.name ? p.name + ' (split)' : 'New plate');
  np.hue = (p.hue + 137) % 360;
  setQ(np, p.q.slice()); np.w = p.w.slice();
  // Each local cell goes to whichever side its world position is on now.
  for (let li = 0; li < N; li++) {
    if (!p.mask[li]) continue;
    const c = worldOfLocal(p, li);
    let goNew = inNew[c];
    if (owner[c] !== pid) goNew = side(c) > 0 ? 1 : 0;  // hidden cells: by side of the line
    if (goNew) {
      np.mask[li] = 1; np.thick[li] = p.thick[li]; np.cont[li] = p.cont[li]; np.born[li] = p.born[li]; np.vh[li] = p.vh[li]; np.vt[li] = p.vt[li];
      p.mask[li] = 0;
    }
  }
  plates.push(np);
  for (let c = 0; c < N; c++) if (owner[c] === pid && inNew[c]) owner[c] = np.id;
  // Pull the halves apart: rifting.
  const s = (spreadKmMyr || 25) / R_KM;
  const spin = cross(mid, nrm);
  np.w = add(p.w, scale(spin, s));
  p.w = sub(p.w, scale(spin, s));
  updateAreas(world);
  world.version++;
  return np;
}

function addHotspot(world, lat, lon, name) {
  const h = { lat, lon, cell: cellLL(lat, lon), name: name || '' };
  world.hotspots.push(h);
  return h;
}

/* ---------------- Queries ---------------- */
function inspect(world, c) {
  const p = world.plates[world.owner[c]];
  if (!p) return null;
  const li = world.lidx[c], t = world.t;
  const r = [VX[c], VY[c], VZ[c]];
  const v = velAt(p, r);
  const east = [-Math.sin(LONC[c] * DEG), Math.cos(LONC[c] * DEG), 0];
  const north = cross(r, east);
  const ve = dot(v, east), vn = dot(v, north);
  return {
    plate: p, lat: LATC[c], lon: LONC[c],
    height: world.elev[c] - world.sea, thick: p.thick[li], cont: p.cont[li],
    age: p.cont[li] < 0.5 ? t - p.born[li] : null,
    volc: volcNow(p, li, t), speed: Math.hypot(ve, vn) / 10, heading: (Math.atan2(ve, vn) / DEG + 360) % 360,
    boundary: ['', 'ridge', 'subduction', 'collision', 'transform'][world.btype[c]] || '',
  };
}
function plateSpeedCm(p) {
  // the fastest surface speed on the plate's equator, cm/yr
  return len(p.w) * R_KM / 10;
}

const api = {
  W, H, N, R_KM, CELL_KM, CELL_RAD, DEG, P, BT, MAX_PLATES,
  VX, VY, VZ, LATC, LONC, AREA, ROWCOS,
  cellOf, cellLL, vecLL, llVec,
  cross, dot, len, norm, add, sub, scale,
  qmul, qconj, qnorm, qaxis, qrot, qslerp, qbetween, qmat, omegaBetween, omegaFromPole, poleOf,
  mulberry32, hashStr, makeNoise, fbm,
  makePlate, localCell, localOfVec, worldOfLocal, setQ, velAt,
  createWorld, columnHeight, oceanDepth, volcNow, addVolc, computeElevation, solveSea, setWaterForSea, setSeaShift,
  rebuildOwnership, updateAreas, step, pushPlate, stopPlate, splitPlate, addHotspot, inspect, plateSpeedCm,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CD = api;
})(typeof self !== 'undefined' ? self : this);
