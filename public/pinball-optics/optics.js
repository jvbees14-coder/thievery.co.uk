/* Pinball Optics — the light.

   Exact 2D ray tracing. Every piece is made of true line segments and
   circular arcs, and a ray is followed from surface to surface:
     - mirrors reflect (angle in = angle out);
     - glass refracts by Snell's law, n1 sin θ1 = n2 sin θ2, with the index
       n depending on wavelength (Cauchy's formula, real glass constants), so
       a flint prism fans white light into a spectrum;
     - past the critical angle there is no refracted ray at all: total
       internal reflection;
     - every glass surface also reflects a little, by the Fresnel equations
       (about 4% head-on, more at a glancing angle), and those weaker rays are
       traced too and drawn fainter;
     - a pellicle beam splitter sends half on and half back; a coloured
       filter passes its own band and absorbs the rest.
   Light carries a weight (its share of the beam's power). Targets add up the
   weight that reaches them, by colour band.

   This file runs on the page and in Node (check.js), so it touches nothing
   but its own arguments. */
(function (root) {
'use strict';

const BOARD_W = 12, BOARD_H = 8;
const STEP = 7.5;                    // pieces turn in 7.5° steps
const EPS = 1e-7;
const MIRROR_R = 0.96;               // protected aluminium, roughly
const FILTER_T = 0.9;

// Cauchy: n(λ) = A + B / λ², λ in micrometres. Constants fitted to the real
// catalogue glasses at the F (486 nm) and C (656 nm) lines.
const MATERIALS = {
  crown: { name: 'Crown glass (BK7)', A: 1.5046, B: 0.00420 },
  flint: { name: 'Dense flint (SF10)', A: 1.689, B: 0.0134 },
};
const nOf = (mat, lam) => mat.A + mat.B / ((lam / 1000) * (lam / 1000));

const LASER_LAM = { red: 650, green: 532, blue: 450 };
// White light, sampled: two wavelengths in each band, each half the band's power.
const WHITE = [440, 470, 510, 545, 610, 650];
const band = (lam) => (lam < 490 ? 'blue' : lam < 580 ? 'green' : 'red');
const BANDS = ['red', 'green', 'blue'];

/* Shapes, in the piece's own frame (cell centre at 0,0; a piece at angle 0
   has its long side up and down, so a beam along +x meets it face on). Every
   piece fits inside a circle of radius 0.45, so it can turn freely in its cell
   and never touch a neighbour. */
const GEOM = {
  mirror: { half: 0.43 },
  splitter: { half: 0.43 },
  filter: { half: 0.4 },
  curved: { R: 3.0, h: 0.42 },        // focal length R/2 = 1.5 cells
  convex: { R: 1.0, h: 0.42 },        // f ≈ 0.97 cells in crown glass
  concave: { R: 1.0, h: 0.4, c: 0.07 },
  prism: { rho: 0.44 },               // equilateral, circumradius
  block: { hx: 0.25, hy: 0.42 },
  absorber: { half: 0.3 },
  laser: { hx: 0.36, hy: 0.2 },
};
const sag = (R, h) => R - Math.sqrt(R * R - h * h);

const ROT_SYM = { mirror: 180, splitter: 180, filter: 180, curved: 360, convex: 180, concave: 180, prism: 120, block: 180, absorber: 90, laser: 360, target: 360, wall: 360 };
const MATERIAL_OF = { convex: 'crown', concave: 'crown', block: 'crown', prism: 'flint' };
const PLACEABLE = ['mirror', 'curved', 'convex', 'concave', 'prism', 'block', 'splitter', 'filter', 'absorber'];

function rectPrims(hx, hy, role, mat) {
  const c = [[hx, -hy], [hx, hy], [-hx, hy], [-hx, -hy]];
  const out = [];
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = c[i], [bx, by] = c[(i + 1) % 4];
    const ex = bx - ax, ey = by - ay, L = Math.hypot(ex, ey);
    out.push({ k: 's', ax, ay, bx, by, nx: ey / L, ny: -ex / L, role, mat });
  }
  return out;
}

/** The surfaces of one piece, in its own frame. */
function localPrims(type, item) {
  const g = GEOM[type];
  switch (type) {
    case 'mirror': case 'splitter': case 'filter':
      return [{ k: 's', ax: 0, ay: -g.half, bx: 0, by: g.half, nx: 1, ny: 0, role: type === 'mirror' ? 'mirror' : type === 'splitter' ? 'split' : 'filter', color: item && item.color }];
    case 'curved': {
      const s = sag(g.R, g.h), al = Math.asin(g.h / g.R);
      // Vertex at +s/2, ends at -s/2: the hollow faces -x.
      return [{ k: 'a', cx: s / 2 - g.R, cy: 0, r: g.R, mid: 0, hs: al, sign: 1, role: 'mirror' }];
    }
    case 'convex': {
      const s = sag(g.R, g.h), al = Math.asin(g.h / g.R);
      return [
        { k: 'a', cx: s - g.R, cy: 0, r: g.R, mid: 0, hs: al, sign: 1, role: 'refract', mat: 'crown' },
        { k: 'a', cx: g.R - s, cy: 0, r: g.R, mid: Math.PI, hs: al, sign: 1, role: 'refract', mat: 'crown' },
      ];
    }
    case 'concave': {
      const s = sag(g.R, g.h), al = Math.asin(g.h / g.R), e = g.c / 2 + s;
      return [
        { k: 'a', cx: g.c / 2 + g.R, cy: 0, r: g.R, mid: Math.PI, hs: al, sign: -1, role: 'refract', mat: 'crown' },
        { k: 'a', cx: -g.c / 2 - g.R, cy: 0, r: g.R, mid: 0, hs: al, sign: -1, role: 'refract', mat: 'crown' },
        { k: 's', ax: e, ay: g.h, bx: -e, by: g.h, nx: 0, ny: 1, role: 'refract', mat: 'crown' },
        { k: 's', ax: -e, ay: -g.h, bx: e, by: -g.h, nx: 0, ny: -1, role: 'refract', mat: 'crown' },
      ];
    }
    case 'prism': {
      // Corners sit half a turn-step off the usual angles, so no corner ever lies on a beam
      // through the cell centre (a ray that meets a corner exactly has no well-defined path).
      const v = [93.75, 213.75, 333.75].map(d => [g.rho * Math.cos(d * Math.PI / 180), -g.rho * Math.sin(d * Math.PI / 180)]);
      const out = [];
      for (let i = 0; i < 3; i++) {
        const [ax, ay] = v[i], [bx, by] = v[(i + 1) % 3];
        // Outward normal: away from the centre.
        let nx = (ay - by), ny = (bx - ax); const L = Math.hypot(nx, ny); nx /= L; ny /= L;
        if (nx * (ax + bx) + ny * (ay + by) < 0) { nx = -nx; ny = -ny; }
        out.push({ k: 's', ax, ay, bx, by, nx, ny, role: 'refract', mat: 'flint' });
      }
      return out;
    }
    case 'block': {
      const out = rectPrims(g.hx, g.hy, 'refract', 'crown');
      for (const p of out) { if (p.nx * p.ax + p.ny * p.ay < 0) { p.nx = -p.nx; p.ny = -p.ny; } }
      return out;
    }
    case 'absorber': return rectPrims(g.half, g.half, 'absorb');
    case 'laser': return rectPrims(g.hx, g.hy, 'absorb');
    default: return [];
  }
}

const cellCentre = (it) => [it.x + 0.5, it.y + 0.5];

function placePrims(prims, cx, cy, deg, item) {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const out = [];
  for (const p of prims) {
    if (p.k === 's') {
      out.push({ k: 's', ax: cx + p.ax * c - p.ay * s, ay: cy + p.ax * s + p.ay * c, bx: cx + p.bx * c - p.by * s, by: cy + p.bx * s + p.by * c,
        nx: p.nx * c - p.ny * s, ny: p.nx * s + p.ny * c, role: p.role, mat: p.mat, color: p.color, item });
    } else {
      // Angles: the frame has y pointing down, so a turn by +a adds a to every polar angle.
      out.push({ k: 'a', cx: cx + p.cx * c - p.cy * s, cy: cy + p.cx * s + p.cy * c, r: p.r, mid: p.mid + a, hs: p.hs, sign: p.sign, role: p.role, mat: p.mat, item });
    }
  }
  return out;
}

/** Everything the light can meet, in board coordinates. */
function compile(scene) {
  const W = scene.w || BOARD_W, H = scene.h || BOARD_H;
  const surf = [], targets = [], sources = [];
  for (const it of scene.items) {
    const [cx, cy] = cellCentre(it);
    if (it.type === 'wall') {
      surf.push(...rectPrims(0.5, 0.5, 'absorb').map(p => ({ ...p, ax: p.ax + cx, ay: p.ay + cy, bx: p.bx + cx, by: p.by + cy, item: it })));
    } else if (it.type === 'target') {
      targets.push({ x: it.fx ?? cx, y: it.fy ?? cy, r: it.r || 0.24, item: it });
    } else if (it.type === 'laser') {
      surf.push(...placePrims(localPrims('laser'), cx, cy, it.a || 0, it));
      const a = (it.a || 0) * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a);
      const ox = cx + dx * (GEOM.laser.hx + 0.01), oy = cy + dy * (GEOM.laser.hx + 0.01);
      const lams = it.color === 'white' ? WHITE : [LASER_LAM[it.color] || 650];
      const offs = it.broad ? [-0.24, -0.12, 0, 0.12, 0.24] : [0];
      const w = (it.color === 'white' ? 0.5 : 1) / offs.length;
      for (const o of offs) for (const lam of lams) sources.push({ x: ox - dy * o, y: oy + dx * o, dx, dy, lam, w, time: 0, inside: null, inItem: null, depth: 0, src: it });
    } else if (GEOM[it.type]) {
      surf.push(...placePrims(localPrims(it.type, it), cx, cy, it.a || 0, it));
    }
  }
  const edge = [[0, 0, W, 0], [W, 0, W, H], [W, H, 0, H], [0, H, 0, 0]];
  for (const [ax, ay, bx, by] of edge) surf.push({ k: 's', ax, ay, bx, by, nx: 0, ny: 0, role: 'edge' });
  return { W, H, surf, targets, sources };
}

function hitSeg(p, ox, oy, dx, dy) {
  const ex = p.bx - p.ax, ey = p.by - p.ay;
  const den = dx * ey - dy * ex;
  if (den > -1e-12 && den < 1e-12) return Infinity;
  const qx = p.ax - ox, qy = p.ay - oy;
  const t = (qx * ey - qy * ex) / den;
  if (t <= EPS) return Infinity;
  const u = (qx * dy - qy * dx) / den;
  return u < -1e-6 || u > 1 + 1e-6 ? Infinity : t;
}
function hitCircle(cx, cy, r, ox, oy, dx, dy, arc) {
  const fx = ox - cx, fy = oy - cy;
  const b = fx * dx + fy * dy, c = fx * fx + fy * fy - r * r;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const sq = Math.sqrt(disc);
  for (const t of [-b - sq, -b + sq]) {
    if (t <= EPS) continue;
    if (!arc) return t;
    const px = ox + dx * t - cx, py = oy + dy * t - cy;
    let d = Math.atan2(py, px) - arc.mid;
    d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
    if (Math.abs(d) <= arc.hs + 1e-9) return t;
  }
  return Infinity;
}

/**
 * Follow every ray from every laser.
 * opts.minW: rays weaker than this are dropped (default 0.006: anything you could see);
 * opts.lean: skip the drawing data (the solver's mode).
 */
function trace(scene, opts = {}) {
  const C = scene._compiled && scene._compiled.v === scene._v ? scene._compiled : compile(scene);
  const minW = opts.minW ?? 0.006, maxSegs = opts.maxSegs ?? 5000, lean = !!opts.lean;
  const segs = [], events = [];
  const tsum = C.targets.map(() => ({ red: 0, green: 0, blue: 0 }));
  const stack = C.sources.map(s => ({ ...s }));
  let count = 0;
  const S = C.surf, T = C.targets;
  while (stack.length && count < maxSegs) {
    const r = stack.pop();
    if (r.w < minW || r.depth > 90) continue;
    let best = Infinity, hit = null, tHit = -1;
    // Inside glass, the only thing light can meet is that piece's own surface.
    const own = r.inItem;
    for (let i = 0; i < S.length; i++) {
      const p = S[i];
      if (own && p.item !== own) continue;
      const t = p.k === 's' ? hitSeg(p, r.x, r.y, r.dx, r.dy) : hitCircle(p.cx, p.cy, p.r, r.x, r.y, r.dx, r.dy, p);
      if (t < best) { best = t; hit = p; }
    }
    for (let i = 0; i < T.length && !own; i++) {
      const g = T[i];
      const t = hitCircle(g.x, g.y, g.r, r.x, r.y, r.dx, r.dy, null);
      if (t < best) { best = t; hit = null; tHit = i; }
    }
    if (best === Infinity) continue;   // only inside glass, grazing a corner: the light scatters away
    if (tHit >= 0 && hit) tHit = -1;
    const px = r.x + r.dx * best, py = r.y + r.dy * best;
    const n = r.inside ? nOf(MATERIALS[r.inside], r.lam) : 1;
    count++;
    segs.push(lean ? { x1: r.x, y1: r.y, x2: px, y2: py, w: r.w } : { x1: r.x, y1: r.y, x2: px, y2: py, lam: r.lam, w: r.w, t0: r.time, n, end: hit ? hit.role : 'target' });
    const time = r.time + best * n;
    if (!hit) { tsum[tHit][band(r.lam)] += r.w; continue; }
    const role = hit.role;
    if (role === 'edge' || role === 'absorb') continue;
    // Surface normal at the hit (outward from glass).
    let nx, ny;
    if (hit.k === 's') { nx = hit.nx; ny = hit.ny; } else { nx = (px - hit.cx) / hit.r * hit.sign; ny = (py - hit.cy) / hit.r * hit.sign; }
    const dn = r.dx * nx + r.dy * ny;
    const child = (dx, dy, w, inside, inItem = r.inItem) => {
      const L = Math.hypot(dx, dy); dx /= L; dy /= L;
      stack.push({ x: px + dx * 1e-6, y: py + dy * 1e-6, dx, dy, lam: r.lam, w, time, inside, inItem, depth: r.depth + 1, src: r.src });
    };
    const rx = r.dx - 2 * dn * nx, ry = r.dy - 2 * dn * ny;
    if (role === 'mirror') {
      if (!lean && r.w >= 0.3 && events.length < 40) events.push({ x: px, y: py, nx, ny, kind: 'reflect', ti: Math.acos(Math.min(1, Math.abs(dn))) });
      child(rx, ry, r.w * MIRROR_R, r.inside);
    } else if (role === 'split') {
      child(rx, ry, r.w * 0.5, r.inside);
      child(r.dx, r.dy, r.w * 0.5, r.inside);
    } else if (role === 'filter') {
      if (band(r.lam) === hit.color) child(r.dx, r.dy, r.w * FILTER_T, r.inside);
    } else if (role === 'refract') {
      // Entering or leaving? The normal points out of the glass.
      let cosI = -dn, n1, n2, mx = nx, my = ny, inside2;
      const ng = nOf(MATERIALS[hit.mat], r.lam);
      if (cosI > 0) { n1 = 1; n2 = ng; inside2 = hit.mat; } else { n1 = ng; n2 = 1; cosI = -cosI; mx = -nx; my = -ny; inside2 = null; }
      const eta = n1 / n2, k = 1 - eta * eta * (1 - cosI * cosI);
      const ti = Math.acos(Math.min(1, cosI));
      if (k < 0) {
        if (!lean && r.w >= 0.3 && events.length < 40) events.push({ x: px, y: py, nx: mx, ny: my, kind: 'tir', ti, n1, n2 });
        child(rx, ry, r.w, r.inside);
      } else {
        const cosT = Math.sqrt(k);
        const rs = (n1 * cosI - n2 * cosT) / (n1 * cosI + n2 * cosT);
        const rp = (n1 * cosT - n2 * cosI) / (n1 * cosT + n2 * cosI);
        const R = (rs * rs + rp * rp) / 2;
        if (!lean && r.w >= 0.3 && events.length < 40) events.push({ x: px, y: py, nx: mx, ny: my, kind: 'refract', ti, tt: Math.acos(cosT), n1, n2, R });
        child(rx, ry, r.w * R, r.inside);
        child(eta * r.dx + (eta * cosI - cosT) * mx, eta * r.dy + (eta * cosI - cosT) * my, r.w * (1 - R), inside2, inside2 ? hit.item : null);
      }
    }
  }
  return { segs, events, tsum, compiled: C, truncated: count >= maxSegs };
}

/** Which targets are lit. A target needs `need` of its colour's power (any band for 'any';
    every band for 'white'); a pure target also goes dark if more than 0.1 of another colour reaches it. */
function evaluate(scene, tr) {
  const T = tr.compiled.targets;
  const lit = T.map((g, i) => targetLit(g.item, tr.tsum[i]));
  return { lit, count: lit.filter(Boolean).length, total: lit.length, all: lit.length > 0 && lit.every(Boolean) };
}
function targetLit(it, s) {
  const need = it.need ?? 0.4, c = it.color || 'any';
  let ok;
  if (c === 'any') ok = s.red + s.green + s.blue >= need;
  else if (c === 'white') ok = BANDS.every(b => s[b] >= need);
  else ok = s[c] >= need;
  if (ok && it.pure && c !== 'any' && c !== 'white') ok = BANDS.every(b => b === c || s[b] < 0.1);
  return ok;
}

/** The cells that light at least `minW` strong passes through: the only cells
    where a new piece can change anything that matters. */
function rayCells(tr, W, H, minW = 0.05) {
  const set = new Set();
  for (const s of tr.segs) {
    if (s.w < minW) continue;
    const L = Math.hypot(s.x2 - s.x1, s.y2 - s.y1), n = Math.max(1, Math.ceil(L / 0.04));
    for (let i = 0; i <= n; i++) {
      const x = s.x1 + (s.x2 - s.x1) * i / n, y = s.y1 + (s.y2 - s.y1) * i / n;
      const cx = Math.floor(x), cy = Math.floor(y);
      if (cx >= 0 && cy >= 0 && cx < W && cy < H) set.add(cy * W + cx);
    }
  }
  return set;
}

/** Wavelength (nm) to an sRGB colour, after the usual piecewise fit to the eye's response. */
function lamRGB(lam) {
  let r = 0, g = 0, b = 0;
  if (lam < 440) { r = -(lam - 440) / 60; b = 1; }
  else if (lam < 490) { g = (lam - 440) / 50; b = 1; }
  else if (lam < 510) { g = 1; b = -(lam - 510) / 20; }
  else if (lam < 580) { r = (lam - 510) / 70; g = 1; }
  else if (lam < 645) { r = 1; g = -(lam - 645) / 65; }
  else r = 1;
  const f = lam < 420 ? 0.3 + 0.7 * (lam - 380) / 40 : lam > 700 ? 0.3 + 0.7 * (780 - lam) / 80 : 1;
  const to = (v) => Math.round(255 * Math.pow(v * f, 0.8));
  return [to(r), to(g), to(b)];
}

const API = { BOARD_W, BOARD_H, STEP, MATERIALS, nOf, LASER_LAM, WHITE, band, BANDS, GEOM, sag, ROT_SYM, MATERIAL_OF, PLACEABLE,
  localPrims, compile, trace, evaluate, targetLit, rayCells, lamRGB };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else root.Optics = API;
})(typeof self !== 'undefined' ? self : globalThis);
