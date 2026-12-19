/* Falling Sand — the world and its rules.

   The world is a grid of cells held in typed arrays: what each cell is (type),
   how hot it is in °C (temp), a small per-cell counter (life: how long a flame
   has left, how far a shoot may still grow, what a cloner copies), a colour
   jitter (shade) and a "moved this tick" stamp. Each tick is one pass of a
   cellular automaton, bottom row to top, with the direction along each row
   flipped every tick so nothing drifts sideways, then one pass of heat
   diffusion.

   This file runs inside worker.js. The page loads it too, for the element
   table (names, colours, numbers for the info cards) and, if workers are
   unavailable, to run the very same engine on the page. Element ids are part
   of the share-code format: never reorder them, only append. */
(function (root) {
'use strict';

const EMPTY = 0, SAND = 1, WATER = 2, STONE = 3, WOOD = 4, FIRE = 5, SMOKE = 6, STEAM = 7, LAVA = 8,
  ICE = 9, SALT = 10, BRINE = 11, ACID = 12, OIL = 13, PLANT = 14, SEED = 15, METAL = 16, RUST = 17,
  GLASS = 18, GUNPOWDER = 19, CLONE = 20, VOID = 21;
const NTYPES = 22;
// Brush tools, never stored in the grid.
const ERASE = 250, HEAT = 251, COOL = 252;
const K_STATIC = 0, K_POWDER = 1, K_LIQUID = 2, K_GAS = 3;
const AMBIENT = 20;

/* The element table. Densities are real ones in kg/m³ (for powders, that of
   a single grain, which is what decides whether it sinks once it's wet); a
   cell falls through, or rises through, a fluid of lower or higher density.
   cond is how readily heat crosses a cell boundary per tick, cap its heat
   capacity per cell (water's is high, so it is slow to heat and to cool).
   ign is the ignition temperature of fuels, burn how eagerly a burning cell
   throws flame into the air next to it, eat how fast it is used up doing so.
   Temperatures in °C. */
const DEFS = [
  { key: 'empty', name: 'Air', color: 0x0c0e14, kind: K_GAS, dens: 1.2, cond: 0.015, cap: 1, t0: AMBIENT },
  { key: 'sand', name: 'Sand', color: 0xe0bf7a, kind: K_POWDER, dens: 2650, cond: 0.05, cap: 1.2, t0: AMBIENT, glass: 1000, vt: 4, flut: 0.02 },
  { key: 'water', name: 'Water', color: 0x2f7fe0, kind: K_LIQUID, dens: 1000, cond: 0.12, cap: 4, t0: AMBIENT, disp: 5, freeze: 0, boil: 100, vt: 3, flut: 0.04 },
  { key: 'stone', name: 'Stone', color: 0x7b7f88, kind: K_STATIC, dens: 2600, cond: 0.02, cap: 2, t0: AMBIENT, melt: 1250 },
  { key: 'wood', name: 'Wood', color: 0x8a5a33, kind: K_STATIC, dens: 600, cond: 0.025, cap: 1.6, t0: AMBIENT, ign: 300, burn: 0.12, eat: 0.006 },
  { key: 'fire', name: 'Fire', color: 0xff8a2a, kind: K_GAS, dens: 0.3, cond: 0.2, cap: 1, t0: 900 },
  { key: 'smoke', name: 'Smoke', color: 0x55585f, kind: K_GAS, dens: 1.0, cond: 0.02, cap: 1, t0: 120 },
  { key: 'steam', name: 'Steam', color: 0xc9d6e6, kind: K_GAS, dens: 0.6, cond: 0.04, cap: 1, t0: 110, condense: 100 },
  { key: 'lava', name: 'Lava', color: 0x3a2a26, kind: K_LIQUID, dens: 2600, cond: 0.03, cap: 2.5, t0: 1200, disp: 2, visc: 0.5, solid: 700, vt: 3.5, flut: 0 },
  { key: 'ice', name: 'Ice', color: 0xa9dcf2, kind: K_POWDER, dens: 917, cond: 0.15, cap: 2, t0: -15, noslide: true, melt: 0, vt: 3, flut: 0.02 },
  { key: 'salt', name: 'Salt', color: 0xeeeef0, kind: K_POWDER, dens: 2160, cond: 0.06, cap: 1.2, t0: AMBIENT, vt: 3.5, flut: 0.03 },
  { key: 'brine', name: 'Salt water', color: 0x3a8fb4, kind: K_LIQUID, dens: 1030, cond: 0.12, cap: 3.9, t0: AMBIENT, disp: 5, freeze: -21, boil: 105, vt: 3, flut: 0.04 },
  { key: 'acid', name: 'Acid', color: 0x9be84a, kind: K_LIQUID, dens: 1220, cond: 0.1, cap: 3, t0: AMBIENT, disp: 3, vt: 3, flut: 0.04 },
  { key: 'oil', name: 'Oil', color: 0x5b3d1c, kind: K_LIQUID, dens: 870, cond: 0.05, cap: 2, t0: AMBIENT, disp: 3, ign: 250, burn: 0.35, eat: 0.05, vt: 2.6, flut: 0.05 },
  { key: 'plant', name: 'Plant', color: 0x3fa34d, kind: K_STATIC, dens: 700, cond: 0.05, cap: 3, t0: AMBIENT, ign: 350, burn: 0.2, eat: 0.03 },
  { key: 'seed', name: 'Seed', color: 0xc9a15a, kind: K_POWDER, dens: 1100, cond: 0.05, cap: 1.5, t0: AMBIENT, ign: 300, burn: 0.2, eat: 0.12, vt: 1.8, flut: 0.25 },
  { key: 'metal', name: 'Metal', color: 0x9aa3ad, kind: K_STATIC, dens: 7870, cond: 0.24, cap: 1.2, t0: AMBIENT },
  { key: 'rust', name: 'Rust', color: 0x9c4a22, kind: K_POWDER, dens: 5240, cond: 0.05, cap: 1.2, t0: AMBIENT, vt: 4.6, flut: 0.01 },
  { key: 'glass', name: 'Glass', color: 0xa6d8d4, kind: K_STATIC, dens: 2500, cond: 0.04, cap: 1.5, t0: AMBIENT },
  { key: 'gunpowder', name: 'Gunpowder', color: 0x3b3b40, kind: K_POWDER, dens: 1700, cond: 0.05, cap: 1.2, t0: AMBIENT, ign: 280, vt: 3.2, flut: 0.03 },
  { key: 'clone', name: 'Clone', color: 0xd6b23a, kind: K_STATIC, dens: 0, cond: 0, cap: 1, t0: AMBIENT },
  { key: 'void', name: 'Void', color: 0x2a1240, kind: K_STATIC, dens: 0, cond: 0, cap: 1, t0: AMBIENT },
];

// Flat lookup tables, so the hot loops never touch an object.
const KIND = new Uint8Array(NTYPES), DENS = new Float32Array(NTYPES), COND = new Float32Array(NTYPES),
  ICAP = new Float32Array(NTYPES), T0 = new Float32Array(NTYPES), IGN = new Float32Array(NTYPES),
  BURN = new Float32Array(NTYPES), EAT = new Float32Array(NTYPES), DISP = new Uint8Array(NTYPES),
  SLIDE = new Uint8Array(NTYPES), RELAX = new Float32Array(NTYPES), ACIDP = new Float32Array(NTYPES),
  VT = new Float32Array(NTYPES), FLUT = new Float32Array(NTYPES);
DEFS.forEach((d, t) => {
  KIND[t] = d.kind; DENS[t] = d.dens; COND[t] = d.cond; ICAP[t] = 1 / d.cap; T0[t] = d.t0;
  IGN[t] = d.ign || 1e9; BURN[t] = d.burn || 0; EAT[t] = d.eat || 0; DISP[t] = d.disp || 0;
  SLIDE[t] = d.kind === K_POWDER && !d.noslide ? 1 : 0;
  VT[t] = d.vt || 1; FLUT[t] = d.flut || 0;
});
/* Falling through air. A falling cell keeps its speed (vel, cells per tick)
   from tick to tick. Gravity adds G each tick, less quadratic air drag, so the
   speed levels off at the element's terminal speed VT: v += G(1 - (v/VT)²).
   A drop starts at 1 cell per tick. Dense, compact grains (rust, sand) end up
   fastest; light, flat seeds slowest. FLUT is the chance per tick that a
   falling cell is knocked one cell sideways by the air it pushes through. */
const G = 0.12, V0 = 1;
// Air and the gases lose heat to the world beyond the box; nothing else does.
RELAX[EMPTY] = 0.02; RELAX[SMOKE] = 0.02; RELAX[STEAM] = 0.0035;
// How readily acid dissolves each thing per contact (glass, its own kind and the waters: never).
[[SAND, 0.05], [STONE, 0.03], [WOOD, 0.08], [SALT, 0.1], [PLANT, 0.12], [SEED, 0.12], [METAL, 0.06], [RUST, 0.12],
  [GUNPOWDER, 0.1], [ICE, 0.05], [OIL, 0.02]].forEach(([t, p]) => { ACIDP[t] = p; });

/* ---------- a tiny fast random generator (xorshift32) ---------- */
let rs = 0x9e3779b9;
function rnd() { rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5; return (rs >>> 0) * 2.3283064365386963e-10; }

/* ---------- colours ---------- */
const SHADES = 16;
const PAL = new Uint32Array(NTYPES * SHADES);   // ABGR, ready for a Uint32 view of ImageData
const rgba = (r, g, b) => (255 << 24 | (b & 255) << 16 | (g & 255) << 8 | (r & 255)) >>> 0;
const clamp255 = v => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
DEFS.forEach((d, t) => {
  const r = d.color >> 16 & 255, g = d.color >> 8 & 255, b = d.color & 255;
  const spread = t === EMPTY ? 0 : t === WATER || t === BRINE || t === GLASS || t === METAL ? 0.05 : 0.12;
  for (let s = 0; s < SHADES; s++) {
    const k = 1 + (s / (SHADES - 1) - 0.5) * 2 * spread;
    PAL[t * SHADES + s] = rgba(clamp255(r * k), clamp255(g * k), clamp255(b * k));
  }
});
// Incandescence: everything solid or liquid starts to glow dull red near
// 500 °C (the Draper point) and goes orange, yellow and white as it heats.
const GLOW = new Float32Array(256 * 3);
(function () {
  const stops = [[0, 0.35, 0.02, 0], [0.25, 0.8, 0.12, 0.02], [0.5, 1, 0.42, 0.06], [0.75, 1, 0.75, 0.3], [1, 1, 0.97, 0.85]];
  for (let i = 0; i < 256; i++) {
    const f = i / 255;
    let a = stops[0], b = stops[stops.length - 1];
    for (let k = 0; k < stops.length - 1; k++) if (f >= stops[k][0] && f <= stops[k + 1][0]) { a = stops[k]; b = stops[k + 1]; break; }
    const u = (f - a[0]) / (b[0] - a[0] || 1);
    for (let c = 0; c < 3; c++) GLOW[i * 3 + c] = 255 * (a[c + 1] + (b[c + 1] - a[c + 1]) * u);
  }
})();
// Heat view: blue below freezing, near-black at room temperature, then red, yellow, white.
const HEATPAL = new Uint32Array(512);
(function () {
  for (let i = 0; i < 512; i++) {
    const T = heatIndexToT(i);
    let r, g, b;
    if (T < AMBIENT) { const f = Math.min(1, (AMBIENT - T) / 60); r = 20 * (1 - f) + 40 * f; g = 22 * (1 - f) + 120 * f; b = 30 * (1 - f) + 255 * f; }
    else {
      const f = Math.min(1, Math.log(1 + (T - AMBIENT) / 15) / Math.log(1 + 1500 / 15));
      const gi = Math.round(f * 255);
      r = Math.max(20, GLOW[gi * 3]); g = Math.max(22, GLOW[gi * 3 + 1]); b = Math.max(30, GLOW[gi * 3 + 2]);
    }
    HEATPAL[i] = rgba(r, g, b);
  }
})();
function heatIndexToT(i) { return i < 128 ? -100 + i * (120 / 128) : AMBIENT + (i - 128) * (2000 / 384); }
function heatIndex(T) { return T < AMBIENT ? Math.max(0, ((T + 100) * 128 / 120) | 0) : Math.min(511, 128 + (((T - AMBIENT) * 384 / 2000) | 0)); }

/* ================= The engine ================= */
function createEngine(post) {
  let w = 0, h = 0, n = 0;
  let type, temp, life, shade, stamp, fixed, vel;
  let tick = 0, st = 1;
  const counts = new Uint32Array(NTYPES);
  const firstRow = new Int32Array(NTYPES);
  const perf = { step: 0, render: 0, ticks: 0 };
  let ink = Object.create(null);

  function alloc(W, H) {
    w = W; h = H; n = w * h;
    type = new Uint8Array(n); temp = new Float32Array(n).fill(AMBIENT); life = new Uint8Array(n);
    shade = new Uint8Array(n); stamp = new Uint8Array(n); fixed = new Uint8Array(n); vel = new Float32Array(n);
    for (let i = 0; i < n; i++) shade[i] = (rnd() * SHADES) | 0;
    tick = 0;
  }

  function lifeFor(t) {
    if (t === FIRE) return 12 + ((rnd() * 30) | 0);
    if (t === SMOKE) return 60 + ((rnd() * 120) | 0);
    return 0;
  }
  // Turn cell i into t, with t's starting temperature unless one is given.
  function become(i, t, T) {
    type[i] = t; life[i] = lifeFor(t); vel[i] = 0;
    if (T !== undefined) temp[i] = T;
    stamp[i] = st;
  }
  function swap(i, j) {
    const t = type[i]; type[i] = type[j]; type[j] = t;
    const T = temp[i]; temp[i] = temp[j]; temp[j] = T;
    const l = life[i]; life[i] = life[j]; life[j] = l;
    const s = shade[i]; shade[i] = shade[j]; shade[j] = s;
    const v = vel[i]; vel[i] = vel[j]; vel[j] = v;
    stamp[i] = st; stamp[j] = st;
  }

  // Can a cell of type t at i move into j, going down (falling) or up (rising)?
  // Into air always; into another movable thing only if that thing is lighter
  // (when falling) or heavier (when rising), and never powder into powder.
  function tryMove(i, j, t, down, diag) {
    const u = type[j];
    // A diagonal step can't take a gap opened this very tick, or a whole row
    // would slide along in one sweep instead of the edge crumbling.
    if (u === EMPTY) { if (diag && stamp[j] === st) return false; swap(i, j); return true; }
    const ku = KIND[u];
    if (ku === K_STATIC || stamp[j] === st) return false;
    const kt = KIND[t];
    if (kt === K_POWDER && ku === K_POWDER) return false;
    if (kt === K_GAS && ku === K_POWDER) return false;
    if (down ? DENS[u] < DENS[t] : DENS[u] > DENS[t]) {
      // Sinking through a liquid is slower than falling through air.
      if (rnd() < (ku === K_GAS ? 0.95 : 0.45)) { swap(i, j); vel[i] = 0; vel[j] = 0; return true; }
    }
    return false;
  }

  /* Fall straight down as far as this tick's speed allows. Returns where the
     cell ended up, or -1 if it couldn't fall at all. vel is non-zero only
     while a cell is in free fall. Free fall is only through air; dropping
     into a liquid or a gas goes one cell at a time through tryMove and stops
     the fall (their drag is far higher). A cell that catches up with one
     falling more slowly below it slows to that speed rather than landing on
     it. On landing, the speed it hit with is left in landSpeed, so the
     caller can turn it sideways: grains tumble on, drops splash. */
  let landSpeed = 0;
  function fall(i, x, y, t) {
    landSpeed = 0;
    let v = vel[i] < V0 ? V0 : vel[i];
    let steps = v | 0;
    if (rnd() < v - steps) steps++;
    let cur = i, cy = y, moved = 0;
    while (moved < steps && cy + 1 < h) {
      const j = cur + w;
      if (type[j] === EMPTY) { swap(cur, j); cur = j; cy++; moved++; continue; }
      if (moved === 0 && tryMove(cur, j, t, true)) { vel[i] = 0; vel[j] = 0; return j; }
      break;
    }
    if (moved === 0 && (cy + 1 >= h || vel[cur + w] === 0)) { vel[i] = 0; return -1; }
    const below = cur + w;
    if (cy + 1 < h && type[below] !== EMPTY) {
      if (vel[below] > 0) { if (v > vel[below]) v = vel[below]; }   // still falling, behind a slower one
      else { vel[cur] = 0; landSpeed = v; return cur; }              // landed
    }
    if (cy + 1 >= h) { vel[cur] = 0; landSpeed = v; return cur; }
    // Still in the air: accelerate toward the terminal speed and maybe drift.
    const vt = VT[t];
    v += G * (1 - (v * v) / (vt * vt));
    vel[cur] = v;
    if (FLUT[t] && rnd() < FLUT[t]) {
      const d = rnd() < 0.5 ? -1 : 1, xx = cur - cy * w + d;
      if (xx >= 0 && xx < w && type[cur + d] === EMPTY) { swap(cur, cur + d); cur += d; }
    }
    return cur;
  }

  function movePowder(i, x, y, t) {
    if (y + 1 >= h) { vel[i] = 0; return; }
    const k = fall(i, x, y, t);
    if (k >= 0) {
      // A grain that hits the heap at speed tumbles on down its side.
      if (landSpeed >= 2 && SLIDE[t]) slide(k, k % w, t);
      return;
    }
    if (!SLIDE[t]) return;
    slide(i, x, t);
  }
  function slide(i, x, t) {
    const j = i + w;
    if (j >= n) return;
    const d = rnd() < 0.5 ? -1 : 1;
    if (x + d >= 0 && x + d < w && tryMove(i, j + d, t, true, true)) return;
    if (x - d >= 0 && x - d < w) tryMove(i, j - d, t, true, true);
  }

  function moveLiquid(i, x, y, t) {
    if (t === LAVA && rnd() > 0.5) return;   // lava is thick: it moves on about half of ticks
    if (y + 1 < h) {
      const k = fall(i, x, y, t);
      if (k >= 0) {
        // A drop that lands fast splashes: it carries on sideways this tick.
        if (landSpeed >= 2) spread(k, k % w, (k / w) | 0, t);
        return;
      }
      const j = i + w;
      const d = rnd() < 0.5 ? -1 : 1;
      if (x + d >= 0 && x + d < w && tryMove(i, j + d, t, true, true)) return;
      if (x - d >= 0 && x - d < w && tryMove(i, j - d, t, true, true)) return;
    }
    spread(i, x, y, t);
  }
  // Spread sideways, as far as DISP cells, through air or gas.
  function spread(i, x, y, t) {
    let d = rnd() < 0.5 ? -1 : 1;
    for (let pass = 0; pass < 2; pass++, d = -d) {
      let to = -1;
      for (let k = 1, nx = x + d; k <= DISP[t] && nx >= 0 && nx < w; k++, nx += d) {
        const j = i + d * k, u = type[j];
        if (u !== EMPTY && KIND[u] !== K_GAS) break;
        to = j;
        if (y + 1 < h && type[j + w] === EMPTY) break;   // found an edge to pour over
      }
      if (to >= 0) { swap(i, to); return; }
    }
  }

  function moveGas(i, x, y, t) {
    if (t === FIRE && rnd() < 0.45) return;   // flames lick upward, they don't shoot
    if (y > 0) {
      const j = i - w;
      if (rnd() < 0.8 && tryMove(i, j, t, false)) return;
      const d = rnd() < 0.5 ? -1 : 1;
      if (x + d >= 0 && x + d < w && tryMove(i, j + d, t, false, true)) return;
      if (x - d >= 0 && x - d < w && tryMove(i, j - d, t, false, true)) return;
    }
    const d = rnd() < 0.5 ? -1 : 1;
    if (x + d >= 0 && x + d < w) {
      const j = i + d;
      if (type[j] === EMPTY) swap(i, j);
    }
  }

  // A random one of the four neighbours, or -1 at the edge.
  function randomNeighbour(i, x, y) {
    const r = (rnd() * 4) | 0;
    if (r === 0) return y > 0 ? i - w : -1;
    if (r === 1) return y + 1 < h ? i + w : -1;
    if (r === 2) return x > 0 ? i - 1 : -1;
    return x + 1 < w ? i + 1 : -1;
  }
  function airNeighbour(i, x, y) {
    // Flames go up by preference.
    if (y > 0 && type[i - w] === EMPTY && rnd() < 0.6) return i - w;
    const j = randomNeighbour(i, x, y);
    return j >= 0 && type[j] === EMPTY ? j : -1;
  }

  function explode(cx, cy) {
    const R = 3, P = 4;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= w || y >= h || dx * dx + dy * dy > R * R) continue;
      const i = y * w + x, t = type[i];
      if (t === EMPTY || (dx === 0 && dy === 0)) continue;
      const k = KIND[t];
      if (k === K_POWDER || k === K_LIQUID) {
        // The blast throws loose things outward.
        const dist = Math.sqrt(dx * dx + dy * dy) || 1, reach = R + 1 + rnd() * P;
        const tx = Math.round(cx + dx / dist * reach), ty = Math.round(cy + dy / dist * reach);
        if (tx >= 0 && ty >= 0 && tx < w && ty < h) {
          const j = ty * w + tx;
          if (type[j] === EMPTY) { swap(i, j); temp[j] += 150; continue; }
        }
        temp[i] += 300;
      } else if (t === WOOD || t === PLANT) {
        temp[i] = Math.max(temp[i], 700);
      }
    }
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= w || y >= h || dx * dx + dy * dy > R * R) continue;
      const i = y * w + x;
      if (type[i] === EMPTY) become(i, FIRE, 1300);
      else if (type[i] === WATER || type[i] === BRINE) become(i, STEAM, 140);
      else temp[i] = Math.max(temp[i], 450);
    }
    become(cy * w + cx, FIRE, 1500);
  }

  function updateCell(i, x, y, t) {
    const T = temp[i];
    switch (t) {
      case SAND:
        if (T > 1000 && rnd() < 0.02) { become(i, GLASS, T); return; }
        break;
      case WATER: case BRINE: {
        const brine = t === BRINE, bp = brine ? 105 : 100, fp = brine ? -21 : 0;
        /* Latent heat. Water at its boiling point stays there, banking every
           extra degree in life[i] until it has soaked up the heat it takes to
           turn into steam (about what it took to warm it from 0 to 100, five
           times over). Freezing works the same way the other side of 0: the
           heat must be drawn out before it becomes ice. In between, nothing
           is banked. One unit of life is 10.8 (boiling) or 2.5 (freezing)
           degree-cells of heat. */
        if (T > bp) {
          const l = life[i] + (T - bp) * 0.37;
          temp[i] = bp;
          if (l >= 200) {
            // Boiled. Salt water leaves its salt behind.
            if (brine && rnd() < 0.5) become(i, SALT, bp); else become(i, STEAM, bp + 5);
            return;
          }
          life[i] = l;
        } else if (T < fp) {
          const l = life[i] + (fp - T) * 1.6;
          temp[i] = fp;
          if (l >= 128) {
            // Frozen. Sea ice pushes its salt out (brine rejection).
            if (brine && rnd() < 0.5) become(i, SALT, fp); else become(i, ICE, fp);
            return;
          }
          life[i] = l;
        } else if (life[i]) life[i] = 0;
        const j = randomNeighbour(i, x, y);
        if (j >= 0) {
          const u = type[j];
          if (u === SALT && !brine) { become(i, BRINE, T); become(j, EMPTY); return; }
          // Lava quenched by water cools too fast for crystals to grow: much of
          // it sets as volcanic glass (obsidian), the rest as ordinary rock.
          if (u === LAVA) { become(i, STEAM, 110); if (rnd() < 0.6) become(j, rnd() < 0.6 ? GLASS : STONE, 650); return; }
          if (u === FIRE) { become(j, rnd() < 0.5 ? STEAM : EMPTY); }
          if (u === PLANT && brine && rnd() < 0.02) { become(j, EMPTY); }
        }
        break;
      }
      case ICE: {
        if (T > 0) {
          // Melting soaks up heat without warming: as much as it takes to
          // warm the same water by 80 °C. It is banked in life[i] meanwhile.
          const l = life[i] + T * 0.8;
          temp[i] = 0;
          if (l >= 128) { become(i, WATER, 0); return; }
          life[i] = l;
        }
        const j = randomNeighbour(i, x, y);
        if (j >= 0 && type[j] === SALT && rnd() < 0.3) { become(i, BRINE, T); become(j, EMPTY); return; }
        break;
      }
      case STEAM:
        if (T < 100 && rnd() < 0.012) { become(i, WATER, Math.min(T, 99)); return; }
        break;
      case SMOKE:
        if (--life[i] === 0 || (y === 0 && rnd() < 0.02)) { become(i, EMPTY); return; }
        break;
      case FIRE: {
        if (T < 900) temp[i] = 900;
        if (life[i] === 0 || --life[i] === 0) { become(i, rnd() < 0.25 ? SMOKE : EMPTY); return; }
        // Flame licking a fuel heats it far faster than conduction alone would
        // (it is radiant heat and hot gas washing over the surface).
        // A flame on a fuel clings to it rather than floating off.
        let fuel = 0;
        if (y + 1 < h) fuel += lick(i + w);
        if (y > 0) fuel += lick(i - w);
        if (x > 0) fuel += lick(i - 1);
        if (x + 1 < w) fuel += lick(i + 1);
        if (fuel && rnd() < 0.75) return;
        break;
      }
      case LAVA: {
        if (T < 700 && rnd() < 0.02) { become(i, STONE, T); return; }
        break;
      }
      case STONE:
        if (T > 1250 && rnd() < 0.01) { become(i, LAVA, T); }
        return;
      case METAL: {
        const j = randomNeighbour(i, x, y);
        if (j >= 0) {
          const u = type[j];
          // Iron + water + oxygen → rust. Dissolved salt speeds it up a lot.
          if ((u === WATER && rnd() < 0.0006) || (u === BRINE && rnd() < 0.004)) become(i, RUST, T);
        }
        return;
      }
      case ACID: {
        const j = randomNeighbour(i, x, y);
        if (j >= 0) {
          const u = type[j];
          if (ACIDP[u] && rnd() < ACIDP[u]) {
            become(j, rnd() < 0.3 ? SMOKE : EMPTY);
            temp[i] += 15;   // dissolving gives off heat
            if (rnd() < 0.4) { become(i, EMPTY); return; }   // and uses the acid up
          }
        }
        break;
      }
      case PLANT: {
        if (T >= IGN[PLANT]) { burn(i, x, y, t); return; }
        if (life[i] > 0 && rnd() < 0.06) {
          // A growing tip: reach up (mostly), now and then branch.
          const dx = rnd() < 0.7 ? 0 : rnd() < 0.5 ? -1 : 1;
          if (y > 0 && x + dx >= 0 && x + dx < w) {
            const j = i - w + dx, u = type[j];
            if (u === EMPTY || u === WATER) {
              become(j, PLANT, temp[j]); life[j] = life[i] - 1; shade[j] = (rnd() * SHADES) | 0;
              if (rnd() < 0.08 && life[i] > 6) {
                const s = rnd() < 0.5 ? -1 : 1;
                if (x + s >= 0 && x + s < w && type[i + s] === EMPTY) { become(i + s, PLANT); life[i + s] = Math.min(5, life[i] >> 2); }
              }
            }
          }
          life[i] = 0;
          return;
        }
        const j = randomNeighbour(i, x, y);
        if (j >= 0) {
          const u = type[j];
          if (u === WATER && rnd() < 0.004) { become(j, PLANT, temp[j]); return; }   // roots drink and grow
          if (u === BRINE && rnd() < 0.01) { become(i, EMPTY); return; }            // salt dries a plant out
        }
        return;
      }
      case SEED: {
        if (T >= IGN[SEED]) { burn(i, x, y, t); return; }
        // Sprout once resting on something, with water touching it.
        if (y + 1 < h && type[i + w] !== EMPTY && KIND[type[i + w]] !== K_LIQUID || y + 1 >= h) {
          const j = randomNeighbour(i, x, y);
          if (j >= 0 && type[j] === WATER && rnd() < 0.05) {
            become(j, EMPTY);
            become(i, PLANT, T); life[i] = 18 + ((rnd() * 40) | 0);
            return;
          }
        }
        break;
      }
      case CLONE: {
        let c = life[i];
        if (!c) {
          const j = randomNeighbour(i, x, y);
          if (j >= 0) { const u = type[j]; if (u !== EMPTY && u !== CLONE && u !== VOID) life[i] = u; }
          return;
        }
        if (rnd() < 0.5) {
          // A tap delivers its stuff at that stuff's own temperature, and keeps
          // what it has just delivered at it (so a lava source stays molten).
          const j = randomNeighbour(i, x, y);
          if (j >= 0 && type[j] === EMPTY) { become(j, c, T0[c]); shade[j] = (rnd() * SHADES) | 0; }
          else if (j >= 0 && type[j] === c && KIND[c] !== K_STATIC) temp[j] = T0[c];
        }
        return;
      }
      case VOID: {
        if (y > 0) eatVoid(i - w);
        if (y + 1 < h) eatVoid(i + w);
        if (x > 0) eatVoid(i - 1);
        if (x + 1 < w) eatVoid(i + 1);
        return;
      }
      case GUNPOWDER:
        if (T >= IGN[GUNPOWDER]) { explode(x, y); return; }
        break;
      case WOOD: case OIL:
        if (T >= IGN[t]) { if (burn(i, x, y, t)) return; }
        break;
    }
    const k = KIND[t];
    if (k === K_POWDER) movePowder(i, x, y, t);
    else if (k === K_LIQUID) moveLiquid(i, x, y, t);
    else if (k === K_GAS) moveGas(i, x, y, t);
  }
  function lick(j) { const u = type[j]; if (IGN[u] < 1e9) { if (temp[j] < 900) temp[j] += 30; return 1; } return 0; }
  function eatVoid(j) { const u = type[j]; if (u !== EMPTY && u !== VOID && u !== CLONE) { type[j] = EMPTY; life[j] = 0; temp[j] = AMBIENT; vel[j] = 0; } }

  // A fuel above its ignition point burns only where it touches air: it
  // throws flame into the air and keeps itself hot, and is slowly used up.
  // Returns true if the cell itself turned into flame.
  function burn(i, x, y, t) {
    const a = airNeighbour(i, x, y);
    if (a < 0) return false;
    if (temp[i] < 650) temp[i] = 650;
    if (rnd() < BURN[t]) become(a, FIRE, 900);
    if (rnd() < EAT[t]) { become(i, FIRE, 900); return true; }
    return false;
  }

  function step() {
    tick++;
    st = (st + 1) & 255; if (st === 0) { stamp.fill(0); st = 1; }
    const ltr = (tick & 1) === 0;
    for (let y = h - 1; y >= 0; y--) {
      const row = y * w;
      if (ltr) {
        for (let x = 0; x < w; x++) { const i = row + x, t = type[i]; if (t !== EMPTY && stamp[i] !== st) updateCell(i, x, y, t); }
      } else {
        for (let x = w - 1; x >= 0; x--) { const i = row + x, t = type[i]; if (t !== EMPTY && stamp[i] !== st) updateCell(i, x, y, t); }
      }
    }
    diffuse(ltr);
  }

  /* Heat moves across every shared edge in proportion to the temperature
     difference, limited by the poorer conductor of the pair, and changes each
     side's temperature in inverse proportion to its heat capacity. Hot air
     rises (its heat swaps with cooler air above), and air and gases leak heat
     to the room outside. */
  function diffuse(ltr) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let xx = 0; xx < w; xx++) {
        const x = ltr ? xx : w - 1 - xx, i = row + x, a = type[i];
        const ca = COND[a];
        if (ca === 0) continue;
        let Ti = temp[i];
        if (x + 1 < w) {
          const j = i + 1, b = type[j], k = ca < COND[b] ? ca : COND[b];
          if (k > 0) { const d = (Ti - temp[j]) * k; Ti -= d * ICAP[a]; temp[j] += d * ICAP[b]; }
        }
        if (y + 1 < h) {
          const j = i + w, b = type[j], k = ca < COND[b] ? ca : COND[b];
          if (k > 0) {
            const d = (Ti - temp[j]) * k; Ti -= d * ICAP[a]; temp[j] += d * ICAP[b];
            // Convection: warm air below cooler air trades places with it.
            if (b === EMPTY && a === EMPTY && temp[j] > Ti + 2 && rnd() < 0.5) { const s = temp[j]; temp[j] = Ti; Ti = s; }
          }
        }
        const r = RELAX[a];
        if (r) Ti += (AMBIENT - Ti) * r;
        temp[i] = Ti;
      }
    }
  }

  /* ---------- painting ---------- */
  let challengeMode = false;
  function paintDisc(cx, cy, r, el, used) {
    const r2 = r * r + r * 0.8;
    const x0 = Math.max(0, Math.ceil(cx - r)), x1 = Math.min(w - 1, Math.floor(cx + r));
    const y0 = Math.max(0, Math.ceil(cy - r)), y1 = Math.min(h - 1, Math.floor(cy + r));
    const solid = el < NTYPES && KIND[el] === K_STATIC;
    const spray = el === FIRE ? 0.5 : el < NTYPES && !solid ? 0.2 : 1;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy > r2) continue;
      const i = y * w + x, cur = type[i];
      if (el === ERASE) {
        if (cur !== EMPTY && !fixed[i]) { type[i] = EMPTY; life[i] = 0; temp[i] = AMBIENT; vel[i] = 0; }
        continue;
      }
      // The heat brushes count one grain for every eight cells they touch, so
      // a daily score can't hide a long blast of heat behind "0 grains".
      if (el === HEAT) { if (cur !== VOID && cur !== CLONE) { temp[i] = Math.min(2500, temp[i] + 12); if (rnd() < 0.125) used.n++; } continue; }
      if (el === COOL) { if (cur !== VOID && cur !== CLONE) { temp[i] = Math.max(-150, temp[i] - 12); if (rnd() < 0.125) used.n++; } continue; }
      if (cur === el) continue;
      if (fixed[i] && cur !== EMPTY) continue;
      // Paint fills air. Outside a challenge, solids may also be drawn
      // straight through anything loose (to wall off water, say).
      const ok = cur === EMPTY || (!challengeMode && solid && KIND[cur] !== K_STATIC) || (!challengeMode && KIND[cur] === K_GAS && el !== cur);
      if (!ok || rnd() >= spray) continue;
      type[i] = el; temp[i] = T0[el]; life[i] = lifeFor(el); shade[i] = (rnd() * SHADES) | 0; fixed[i] = 0; vel[i] = 0;
      used.n++;
    }
  }
  function paintLine(p) {
    const used = { n: 0 };
    const dx = p.x1 - p.x0, dy = p.y1 - p.y0;
    const len = Math.sqrt(dx * dx + dy * dy);
    const stepLen = Math.max(0.5, p.r * 0.5);
    const steps = Math.max(1, Math.ceil(len / stepLen));
    for (let s = 0; s <= steps; s++) {
      if (s === 0 && p.skipFirst) continue;
      paintDisc(p.x0 + dx * s / steps, p.y0 + dy * s / steps, p.r, p.el, used);
    }
    if (used.n || p.el === HEAT || p.el === COOL) ink[p.el] = (ink[p.el] || 0) + used.n;
  }

  /* ---------- drawing the frame ---------- */
  function render(buf, heatView, goal) {
    const px = new Uint32Array(buf);
    counts.fill(0); firstRow.fill(-1);
    let zone = 0;
    const zr = goal && goal.rect, zel = goal && goal.els;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x, t = type[i], T = temp[i];
        counts[t]++;
        if (firstRow[t] < 0) firstRow[t] = y;
        if (zr && x >= zr[0] && x <= zr[2] && y >= zr[1] && y <= zr[3] && zel.indexOf(t) >= 0) zone++;
        if (heatView) {
          const c = HEATPAL[heatIndex(T)];
          px[i] = t === EMPTY ? c : t === STONE || t === METAL || t === GLASS || t === WOOD ? (c & 0xff000000) | ((c & 0xfefefe) >> 1) + 0x101010 : c;
          continue;
        }
        let c;
        if (t === EMPTY) {
          if (T > 120) { const f = Math.min(1, (T - 120) / 900) * 0.35, g = (f * 255) | 0; c = rgba(12 + (GLOW[g * 3] - 12) * f, 14 + (GLOW[g * 3 + 1] - 14) * f, 20); }
          else c = PAL[0];
        } else if (t === FIRE) {
          const l = life[i], f = l > 30 ? 1 : l / 30;
          c = rgba(255, 70 + 150 * f * (0.7 + rnd() * 0.3), 20 + 60 * f * f);
        } else if (t === SMOKE) {
          const f = Math.min(1, life[i] / 90) * 0.75;
          const s = 0x50 + shade[i] * 2;
          c = rgba(12 + (s - 12) * f, 14 + (s - 14) * f, 20 + (s + 6 - 20) * f);
        } else {
          c = PAL[t * SHADES + shade[i]];
          if (t === CLONE && life[i]) { if ((x + y) & 1) c = PAL[life[i] * SHADES + 8]; }
          if (T > 480 && KIND[t] !== K_GAS) {
            const f = T > 1500 ? 1 : (T - 480) / 1020, gi = (f * 255) | 0, m = Math.min(1, f * 2.2) * 0.92;
            const r = c & 255, g = c >> 8 & 255, b = c >> 16 & 255;
            c = rgba(r + (GLOW[gi * 3] - r) * m, g + (GLOW[gi * 3 + 1] - g) * m, b + (GLOW[gi * 3 + 2] - b) * m);
          } else if (t === ICE && T > -2) {
            c = PAL[t * SHADES + (shade[i] >> 1)];
          }
        }
        px[i] = c;
      }
    }
    return zone;
  }

  function handle(m) {
    switch (m.cmd) {
      case 'init': alloc(m.w, m.h); challengeMode = !!m.challenge; break;
      case 'load': {
        alloc(m.w, m.h); challengeMode = !!m.challenge;
        type.set(m.type);
        if (m.fixed) fixed.set(m.fixed);
        for (let i = 0; i < n; i++) {
          const t = type[i] < NTYPES ? type[i] : 0; type[i] = t;
          temp[i] = m.temp && m.temp[i] === m.temp[i] ? m.temp[i] : T0[t];   // NaN means "its usual temperature"
          // Only a cloner's memory (what it copies) travels in a saved world.
          life[i] = t === CLONE ? (m.life && m.life[i] < NTYPES && m.life[i] !== CLONE ? m.life[i] : 0) : lifeFor(t);
        }
        break;
      }
      case 'clear': {
        for (let i = 0; i < n; i++) if (!fixed[i]) { type[i] = EMPTY; life[i] = 0; }
        vel.fill(0);
        temp.fill(AMBIENT);
        break;
      }
      case 'snapshot':
        post({ type: 'snapshot', id: m.id, w, h, cells: type.slice(), life: life.slice(), temp: m.withTemp ? temp.slice() : null });
        break;
      case 'frame': {
        ink = Object.create(null);
        if (m.paints) for (const p of m.paints) paintLine(p);
        const t0 = performance.now();
        for (let k = 0; k < m.ticks; k++) step();
        const t1 = performance.now();
        const zone = render(m.buf, m.heat, m.goal);
        const t2 = performance.now();
        if (m.ticks) { perf.step += ((t1 - t0) / m.ticks - perf.step) * 0.05; perf.ticks = m.ticks; }
        perf.render += (t2 - t1 - perf.render) * 0.05;
        let probe = null;
        if (m.probe) {
          const [x, y] = m.probe;
          if (x >= 0 && y >= 0 && x < w && y < h) { const i = y * w + x; probe = { t: type[i], T: temp[i], c: type[i] === CLONE ? life[i] : 0 }; }
        }
        post({ type: 'frame', buf: m.buf, tick, ticks: m.ticks, w, h, counts: Array.from(counts), firstRow: Array.from(firstRow), zone, probe, ink, perf: { step: perf.step, render: perf.render, last: t1 - t0 } }, [m.buf]);
        break;
      }
    }
  }
  return handle;
}

/* ---------- scene building helpers (used by the page for presets and puzzles) ---------- */
function Grid(w, h) { this.w = w; this.h = h; this.cells = new Uint8Array(w * h); this.fixed = new Uint8Array(w * h); this.temp = new Float32Array(w * h).fill(NaN); this.life = new Uint8Array(w * h); }
Grid.prototype.set = function (x, y, t, fix) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
  this.cells[y * this.w + x] = t; if (fix) this.fixed[y * this.w + x] = 1;
  if (this.T !== undefined) this.temp[y * this.w + x] = this.T;
};
Grid.prototype.rect = function (x0, y0, x1, y1, t, fix) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, t, fix); };
Grid.prototype.disc = function (cx, cy, r, t, fix) { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + r) this.set(cx + x, cy + y, t, fix); };
Grid.prototype.line = function (x0, y0, x1, y1, th, t, fix) {
  const len = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let s = 0; s <= len; s++) { const x = x0 + (x1 - x0) * s / len, y = y0 + (y1 - y0) * s / len; for (let k = 0; k < th; k++) this.set(x, y + k, t, fix); }
};

root.FS = {
  EMPTY, SAND, WATER, STONE, WOOD, FIRE, SMOKE, STEAM, LAVA, ICE, SALT, BRINE, ACID, OIL, PLANT, SEED, METAL, RUST, GLASS, GUNPOWDER, CLONE, VOID,
  ERASE, HEAT, COOL, NTYPES, K_STATIC, K_POWDER, K_LIQUID, K_GAS, AMBIENT,
  DEFS, PAL, SHADES, createEngine, Grid,
};
})(typeof self !== 'undefined' ? self : this);
