/* Pocket Universe — the physics.

   Gravity, collisions, break-ups and tides, and nothing about drawing or the
   page. It is a classic script, not a module, on purpose: its top-level names
   (bodies, simTime, step, computeAcc and the rest) are shared with whatever
   loads it, so the page uses them as it always did, a worker can
   importScripts it and run the same steps, and the server can run it in a
   vm context to replay a daily puzzle exactly.

   What the physics needs from its host it asks through `hooks`: a sound for
   an impact, a ring where something broke, a line of text, and word that a
   body has been replaced by another (so the camera and the selection can
   follow it). The host sets them; the defaults do nothing.

   Random numbers come from rng(), Math.random unless seedRandom() has been
   called, so a seeded run is the same run everywhere. Distances inside the
   physics are square roots, never Math.hypot, which browsers may round
   differently. */

const G = 1;                 // gravitational constant in sim units
const SOFT2 = 4;             // softening (squared) keeps close passes finite
const MAX_SUB_DT = 0.125;    // largest integration step
const MIN_SUB_DT = 0.004;    // smallest step, used only during very close passes
const STEP_ETA = 0.25;       // accuracy factor for adaptive steps
const MAX_BODIES = 1600;
const TREE_MIN = 140;        // above this many bodies, use the Barnes–Hut tree
const THETA2 = 0.55 * 0.55;  // Barnes–Hut opening angle (squared)
const CELL = 6;              // collision grid cell size
const KIND_NAMES = { moon: 'Moon', comet: 'Comet', planet: 'Rocky planet', giant: 'Gas giant', star: 'Star', bh: 'Black hole' };

// The universe as it stands.
let bodies = [];
let nextId = 1;
let simTime = 0;
let merges = 0;
let spawnQueue = [];

const hooks = {
  impact() {}, effect() {}, flash() {}, merging() {}, shredded() {}, replaced() {},
  reduceMotion: false,
};

// Mulberry32: small, fast and the same everywhere. Seeded, it makes a run repeatable.
let rng = Math.random;
function seedRandom(seed) {
  if (seed === null || seed === undefined) { rng = Math.random; return; }
  let a = seed >>> 0;
  rng = function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const len = (x, y) => Math.sqrt(x * x + y * y);

function hsl(h, s, l) {
  s /= 100; l /= 100;
  const k = n => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}
const rand = (a, b) => a + rng() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function gauss() { let u = 0, v = 0; while (!u) u = rng(); while (!v) v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const packRGB = c => (c[0] << 16) | (c[1] << 8) | c[2];
const unpackRGB = p => [(p >> 16) & 255, (p >> 8) & 255, p & 255];

function radiusFor(m, bh) { return bh ? 7 + Math.cbrt(m) * 0.2 : Math.max(1.6, 1.9 * Math.cbrt(m)); }
function kindFor(b) {
  if (b.bh) return 'bh';
  if (b.m >= 200) return 'star';
  if (b.m >= 10) return 'giant';
  if (b.comet && b.m < 1) return 'comet';
  return b.m >= 1 ? 'planet' : 'moon';
}
function colorFor(b) {
  if (b.tint && (b.kind === 'moon' || b.kind === 'planet')) return b.tint;
  switch (b.kind) {
    case 'bh': return [255, 150, 70];
    case 'star':
      if (b.m < 600) return [255, 138, 76];
      if (b.m < 2500) return [255, 210, 122];
      if (b.m < 6000) return [255, 244, 220];
      return [200, 220, 255];
    case 'giant': return hsl(18 + (b.hue % 36), 62, 62);
    case 'comet': return [205, 230, 255];
    case 'planet': return b.debris ? hsl(b.hue, 22, 58) : hsl(b.hue, 48, 62);
    default: return b.debris ? hsl(b.hue, 18, 60) : hsl(225, 10, 72);
  }
}
function refresh(b) {
  b.r = radiusFor(b.m, b.bh);
  // Galaxy dust and fragments are drawn at a visible size but collide only when they really touch.
  b.cr = (b.tint || b.debris) && b.m < 10 ? b.r * 0.35 : b.r;
  b.kind = kindFor(b);
  b.color = colorFor(b);
}
function makeBody(x, y, vx, vy, m, opts = {}) {
  const b = {
    id: opts.id ?? nextId++, x, y, vx, vy, ax: 0, ay: 0, m,
    bh: !!opts.bh, comet: !!opts.comet, debris: !!opts.debris, noTidal: !!opts.noTidal,
    mine: !!opts.mine, target: !!opts.target, group: opts.group || 0, grace: opts.grace || 0,
    // A colour only, so it never draws on rng(): a seeded run must not be
    // shifted by bodies made just to be drawn (the ghost while aiming).
    hue: opts.hue ?? Math.random() * 360, tint: opts.tint || null, label: opts.label || null, trail: [], ts: 0, heat: 0, flux: 0, sun: null, born: simTime,
  };
  refresh(b);
  setMotion(b, vx, vy, !!opts.frozen);
  return b;
}
/* A frozen body is held exactly where it is: nothing moves it, though it
   still pulls on everything else and can still be hit. Its velocity is zero
   while it is held; the one it had is kept in hvx, hvy for when it is let go,
   and is what is written down for it (motionOf) in snapshots and codes. */
function setMotion(b, vx, vy, frozen) {
  b.frozen = frozen;
  b.hvx = frozen ? vx : 0; b.hvy = frozen ? vy : 0;
  b.vx = frozen ? 0 : vx; b.vy = frozen ? 0 : vy;
}
const motionOf = (b) => (b.frozen ? [b.hvx, b.hvy] : [b.vx, b.vy]);
function nameOf(b) { return b.label || `${b.debris ? 'Fragment' : KIND_NAMES[b.kind]} ${b.id}`; }

/* ================= Physics: direct sum for small systems ================= */
let collisionPairs = [];
let maxAcc2 = 0;
function computeAccDirect() {
  const n = bodies.length;
  for (let i = 0; i < n; i++) { bodies[i].ax = 0; bodies[i].ay = 0; }
  for (let i = 0; i < n; i++) {
    const a = bodies[i];
    for (let j = i + 1; j < n; j++) {
      const b = bodies[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const r2 = dx * dx + dy * dy;
      const d2 = r2 + SOFT2;
      const inv = G / (d2 * Math.sqrt(d2));
      a.ax += dx * inv * b.m; a.ay += dy * inv * b.m;
      b.ax -= dx * inv * a.m; b.ay -= dy * inv * a.m;
      const rr = (a.cr + b.cr) * 0.85;
      if (r2 < rr * rr && !(a.tint && b.tint)) collisionPairs.push(a, b);
    }
    const a2 = a.ax * a.ax + a.ay * a.ay;
    if (a2 > maxAcc2 && !a.frozen) maxAcc2 = a2;   // a held body never needs a finer step
  }
}

/* ================= Physics: Barnes–Hut tree for big systems =================
   Bodies are sorted into a quadtree; far-away clumps are treated as one mass at their centre.
   That turns n² work into roughly n·log n, so galaxies can have ~1000 stars. */
const tree = { cap: 0, count: 0, m: null, mx: null, my: null, cx: null, cy: null, hs: null, child: null, body: null };
function tGrow(min) {
  const cap = Math.max(min, tree.cap * 2, 1024);
  for (const k of ['m', 'mx', 'my', 'cx', 'cy', 'hs']) { const B = new Float64Array(cap); if (tree[k]) B.set(tree[k]); tree[k] = B; }
  { const B = new Int32Array(cap * 4); if (tree.child) B.set(tree.child); tree.child = B; }
  { const B = new Int32Array(cap); if (tree.body) B.set(tree.body); tree.body = B; }
  tree.cap = cap;
}
function tNode(cx, cy, hs) {
  if (tree.count >= tree.cap) tGrow(tree.count + 1);
  const i = tree.count++;
  tree.m[i] = 0; tree.mx[i] = 0; tree.my[i] = 0; tree.cx[i] = cx; tree.cy[i] = cy; tree.hs[i] = hs; tree.body[i] = -1;
  return i;
}
function tInsert(i) {
  const B = bodies[i]; const x = B.x, y = B.y, m = B.m;
  let node = 0, depth = 0;
  for (;;) {
    tree.m[node] += m; tree.mx[node] += m * x; tree.my[node] += m * y;
    const b = tree.body[node];
    if (b === -1) { tree.body[node] = i; return; }
    if (b === -3) return;                         // overfull bucket (bodies on top of each other)
    const cx = tree.cx[node], cy = tree.cy[node];
    if (b >= 0) {
      if (depth >= 48) { tree.body[node] = -3; return; }
      const h = tree.hs[node] / 2;
      const c0 = tNode(cx - h, cy - h, h); tNode(cx + h, cy - h, h); tNode(cx - h, cy + h, h); tNode(cx + h, cy + h, h);
      for (let q = 0; q < 4; q++) tree.child[node * 4 + q] = c0 + q;
      const O = bodies[b];
      const cb = c0 + (O.x >= cx ? 1 : 0) + (O.y >= cy ? 2 : 0);
      tree.body[cb] = b; tree.m[cb] = O.m; tree.mx[cb] = O.m * O.x; tree.my[cb] = O.m * O.y;
      tree.body[node] = -2;
    }
    node = tree.child[node * 4 + (x >= cx ? 1 : 0) + (y >= cy ? 2 : 0)];
    depth++;
  }
}
function buildTree() {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of bodies) { if (b.x < minX) minX = b.x; if (b.x > maxX) maxX = b.x; if (b.y < minY) minY = b.y; if (b.y > maxY) maxY = b.y; }
  if (tree.cap < bodies.length * 3) tGrow(bodies.length * 3);
  tree.count = 0;
  tNode((minX + maxX) / 2, (minY + maxY) / 2, Math.max(maxX - minX, maxY - minY) / 2 + 1);
  for (let i = 0; i < bodies.length; i++) tInsert(i);
}
const tStack = new Int32Array(8192);
function treeForce(i) {
  const B = bodies[i]; const x = B.x, y = B.y;
  if (B.frozen) { B.ax = 0; B.ay = 0; return; }
  let ax = 0, ay = 0, sp = 0;
  tStack[sp++] = 0;
  while (sp) {
    const node = tStack[--sp];
    const m = tree.m[node];
    if (m === 0) continue;
    const b = tree.body[node];
    if (b === i) continue;
    const dx = tree.mx[node] / m - x, dy = tree.my[node] / m - y;
    const r2 = dx * dx + dy * dy;
    const s = tree.hs[node] * 2;
    if (b >= 0 || b === -3 || s * s < THETA2 * r2) {
      const d2 = r2 + SOFT2;
      const inv = G * m / (d2 * Math.sqrt(d2));
      ax += dx * inv; ay += dy * inv;
    } else {
      const c = node * 4;
      tStack[sp++] = tree.child[c]; tStack[sp++] = tree.child[c + 1]; tStack[sp++] = tree.child[c + 2]; tStack[sp++] = tree.child[c + 3];
    }
  }
  B.ax = ax; B.ay = ay;
  const a2 = ax * ax + ay * ay;
  if (a2 > maxAcc2) maxAcc2 = a2;
}
/* Collision detection with a spatial hash: only nearby bodies are compared. */
let gHead = new Int32Array(0), gNext = new Int32Array(0), gX = new Int32Array(0), gY = new Int32Array(0), gBig = new Uint8Array(0);
const hashCell = (ix, iy, mask) => (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663)) & mask;
function gridCollisions() {
  const n = bodies.length;
  let size = 1; while (size < n * 2) size <<= 1;
  const mask = size - 1;
  if (gHead.length !== size) gHead = new Int32Array(size);
  gHead.fill(-1);
  if (gNext.length < n) { gNext = new Int32Array(n * 2); gX = new Int32Array(n * 2); gY = new Int32Array(n * 2); gBig = new Uint8Array(n * 2); }
  const big = [];
  for (let i = 0; i < n; i++) {
    const b = bodies[i];
    if (b.cr * 0.85 * 2 > CELL) { gBig[i] = 1; big.push(i); continue; }
    gBig[i] = 0;
    const ix = Math.floor(b.x / CELL), iy = Math.floor(b.y / CELL);
    gX[i] = ix; gY[i] = iy;
    const h = hashCell(ix, iy, mask);
    gNext[i] = gHead[h]; gHead[h] = i;
  }
  for (let i = 0; i < n; i++) {
    if (gBig[i]) continue;
    const a = bodies[i], ix = gX[i], iy = gY[i];
    for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
      const cx = ix + ox, cy = iy + oy;
      for (let j = gHead[hashCell(cx, cy, mask)]; j !== -1; j = gNext[j]) {
        if (j <= i || gX[j] !== cx || gY[j] !== cy) continue;
        const b = bodies[j];
        if (a.tint && b.tint) continue;   // galaxy stars pass each other, as real ones do
        const dx = b.x - a.x, dy = b.y - a.y, rr = (a.cr + b.cr) * 0.85;
        if (dx * dx + dy * dy < rr * rr) collisionPairs.push(a, b);
      }
    }
  }
  for (const i of big) {
    const a = bodies[i];
    for (let j = 0; j < n; j++) {
      if (j === i || (gBig[j] && j < i)) continue;
      const b = bodies[j];
      const dx = b.x - a.x, dy = b.y - a.y, rr = (a.cr + b.cr) * 0.85;
      if (dx * dx + dy * dy < rr * rr) collisionPairs.push(a, b);
    }
  }
}

function computeAcc() {
  collisionPairs.length = 0;
  maxAcc2 = 0;
  if (bodies.length < TREE_MIN) computeAccDirect();
  else {
    buildTree();
    for (let i = 0; i < bodies.length; i++) treeForce(i);
    gridCollisions();
  }
  relativity();
}

/* ================= Black holes: the bend Einstein added =================
   Close to a black hole, Newton's pull is not the whole story. To first order
   general relativity adds a term that grows with how fast something sweeps
   round (its angular momentum, h): the pull becomes
       G·M/r² · (1 + 3h²/(c²r²)),
   which is what makes an orbit's long axis turn a little each time round, by
   6πGM/(c²a(1−e²)) radians: the precession of Mercury, here strong enough to
   watch. The speed of light is scaled to the game (C_LIGHT), so the effect
   shows within a few dozen radii of a black hole and is tiny anywhere else.
   Only black holes do it, and only to lighter things, and it costs nothing
   when there are none: one pass to find them. */
const C_LIGHT = 40;
const GR_MAX = 2;            // never more than three times Newton's pull, even at the edge
function relativity() {
  const n = bodies.length;
  let any = false;
  for (let i = 0; i < n; i++) if (bodies[i].bh) { any = true; break; }
  if (!any) return;
  const c2 = C_LIGHT * C_LIGHT;
  for (let i = 0; i < n; i++) {
    const h = bodies[i];
    if (!h.bh) continue;
    for (let j = 0; j < n; j++) {
      const b = bodies[j];
      if (b === h || b.bh || b.frozen || b.m >= h.m) continue;
      const rx = b.x - h.x, ry = b.y - h.y;
      const r2 = rx * rx + ry * ry + SOFT2;
      const L = rx * (b.vy - h.vy) - ry * (b.vx - h.vx);
      const k = Math.min(3 * L * L / (c2 * r2), GR_MAX);
      if (k < 1e-4) continue;
      const f = k * G * h.m / (r2 * Math.sqrt(r2));
      b.ax -= rx * f; b.ay -= ry * f;
      const a2 = b.ax * b.ax + b.ay * b.ay;
      if (a2 > maxAcc2) maxAcc2 = a2;
    }
  }
}

/* Smaller steps when something is being pulled hard (a close pass), so it doesn't get flung out by rounding error. */
function stepSize() {
  // Big systems (galaxies) are loosely bound dust, so they can take longer steps.
  const maxH = bodies.length >= TREE_MIN ? 0.25 : MAX_SUB_DT;
  if (!maxAcc2) return maxH;
  const h = STEP_ETA * Math.sqrt(Math.sqrt(SOFT2) / Math.sqrt(maxAcc2));
  return Math.max(MIN_SUB_DT, Math.min(maxH, h));
}

/* ================= Collisions, debris, tidal breakup ================= */

/* How hard a hit has to be to break a body up. The measure is the impact
   energy per unit of total mass, Q, against the energy that disperses half
   of a body of that mass, Q* ≈ 1.9 × its gravitational binding energy per
   unit mass (0.6·G·M/R), the factor Leinhardt & Stewart (2012) found for
   bodies held together by gravity alone. At Q = Q* the largest piece
   left holds half the mass, below half of Q* it is a merge with at most a splash,
   and past 1.8·Q* the body is pulverised. Stars, black holes, galaxy dust and
   pieces that are already debris never break up this way. */
const DISRUPT_FROM = 0.5;
function disruptionOf(a, b, rv2) {
  if (a.bh || b.bh || a.tint || b.tint || a.debris || b.debris) return null;
  const big = a.m >= b.m ? a : b;
  if (big.kind === 'star' || big.m >= 200) return null;
  const M = a.m + b.m;
  const Q = 0.5 * (a.m * b.m / M) * rv2 / M;
  const ratio = Q / (1.9 * 0.6 * G * M / radiusFor(M, false));
  if (ratio < DISRUPT_FROM) return null;
  const left = ratio < 1.8 ? 1 - 0.5 * ratio : 0.1 * Math.pow(ratio / 1.8, -1.5);
  return { ratio, Mlr: M * left };
}

/* Piece masses for `total`, drawn from the power law real fragments follow
   (dN/dm ∝ m^-1.8: a few big chunks, many small), between lo and hi, at most
   `cap` of them, scaled to add up exactly. */
function pieceMasses(total, lo, hi, cap) {
  const e = -0.8, a = Math.pow(lo, e), b = Math.pow(hi, e);
  const out = [];
  let sum = 0;
  while (sum < total && out.length < cap) { const m = Math.pow(a + rng() * (b - a), 1 / e); out.push(m); sum += m; }
  const k = total / sum;
  return out.map(m => m * k).sort((p, q) => q - p);
}

/* A hit hard enough to break the bigger body: what is left of it stays where
   the two met, and the rest is thrown out from the impact site. A glancing
   blow sprays out of the crater; a harder one blows material out through the
   far side as well, in a wider fan. Pieces leave at around the escape speed
   (smaller ones a little faster), so some fall back and some fly off, and
   the momentum of the whole is what it was. */
function shatter(a, b, dis) {
  const big = a.m >= b.m ? a : b, small = big === a ? b : a;
  const slots = MAX_BODIES - bodies.length - spawnQueue.length - 10;
  if (slots < 4) return false;
  const M = a.m + b.m, held = big.frozen;
  const cx = held ? big.x : (a.x * a.m + b.x * b.m) / M, cy = held ? big.y : (a.y * a.m + b.y * b.m) / M;
  const vx = held ? 0 : (a.vx * a.m + b.vx * b.m) / M, vy = held ? 0 : (a.vy * a.m + b.vy * b.m) / M;
  let nx = small.x - big.x, ny = small.y - big.y;
  const nl = len(nx, ny) || 1; nx /= nl; ny /= nl;            // out of the crater
  let dx = small.vx - big.vx, dy = small.vy - big.vy;
  const dl = len(dx, dy) || 1; dx /= dl; dy /= dl;            // on through the body
  const w = clamp((dis.ratio - DISRUPT_FROM) / 1.3, 0, 1);
  let ax = nx * (1 - w) + dx * w, ay = ny * (1 - w) + dy * w;
  const al = len(ax, ay);
  if (al < 1e-6) { ax = nx; ay = ny; } else { ax /= al; ay /= al; }
  const spread = (55 + 125 * w) * Math.PI / 180;

  big.x = cx; big.y = cy; big.vx = vx; big.vy = vy;
  big.m = Math.max(dis.Mlr, 0.02);
  big.comet = false;
  big.mine = a.mine || b.mine;
  refresh(big);
  const thrown = M - big.m;
  const hi = Math.max(0.02, dis.ratio < 1.8 ? Math.min(thrown * 0.35, big.m * 0.5) : thrown * 0.3);
  const lo = Math.min(hi, Math.max(0.02, thrown / 60));
  const masses = pieceMasses(thrown, lo, hi, Math.min(40, slots));
  const vesc = Math.sqrt(2 * G * M / radiusFor(M, false));
  const group = big.id, grace = simTime + 20;
  big.group = group; big.grace = grace;
  let px = 0, py = 0;
  const pieces = [];
  for (const m of masses) {
    const t = (rng() * 2 - 1) * spread;
    const ux = ax * Math.cos(t) - ay * Math.sin(t), uy = ax * Math.sin(t) + ay * Math.cos(t);
    const sp = vesc * rand(0.5, 1.3) * Math.min(2.5, Math.pow(m / masses[0], -1 / 6));
    const dist = big.r + radiusFor(m, false) * 0.35 + 1.5 + rng() * Math.max(2, big.r * 0.6);
    const f = makeBody(cx + ux * dist, cy + uy * dist, vx + ux * sp, vy + uy * sp, m,
      { debris: true, noTidal: true, hue: rng() < 0.7 ? big.hue : small.hue, mine: big.mine, group, grace });
    px += m * ux * sp; py += m * uy * sp;
    pieces.push(f);
  }
  // Share the recoil out over everything, so the total momentum is unchanged.
  const sx = px / M, sy = py / M;
  if (!held) { big.vx -= sx; big.vy -= sy; }
  for (const f of pieces) { f.vx -= sx; f.vy -= sy; }
  spawnQueue.push(...pieces);
  small.dead = true;
  hooks.replaced(small, big);
  hooks.effect({ x: cx, y: cy, r0: big.r, t: 0, color: big.color, size: 1 });
  if (M >= 1) hooks.flash(dis.ratio >= 1 ? `${nameOf(big)} was shattered` : `${nameOf(big)} was broken open`);
  return true;
}

function merge(a, b) {
  const big = a.m >= b.m ? a : b, small = big === a ? b : a;
  const m = a.m + b.m;
  const rv2 = (a.vx - b.vx) ** 2 + (a.vy - b.vy) ** 2;
  const energy = 0.5 * (a.m * b.m / m) * rv2;
  hooks.impact(energy, m, small.m, big.x, big.y, a.bh || b.bh, big.kind === 'star' && small.m >= 10);
  hooks.merging(a, b);

  const dis = disruptionOf(a, b, rv2);
  if (dis && shatter(a, b, dis)) { merges++; return; }

  // Not enough to break it: a merge, with a splash off the smaller body if it was quick.
  const vEsc2 = 2 * G * m / (big.r + small.r);
  const splash = !a.bh && !b.bh && big.kind !== 'star' && !a.debris && !b.debris && !a.tint && !b.tint &&
    small.m >= 0.3 && rv2 > 1.5 * vEsc2 && bodies.length + spawnQueue.length < MAX_BODIES - 20;
  const nx0 = small.x - big.x, ny0 = small.y - big.y;
  const nlen = len(nx0, ny0) || 1;

  if (!big.frozen) {
    big.x = (a.x * a.m + b.x * b.m) / m;
    big.y = (a.y * a.m + b.y * b.m) / m;
    big.vx = (a.vx * a.m + b.vx * b.m) / m;
    big.vy = (a.vy * a.m + b.vy * b.m) / m;
  }
  big.m = m;
  big.bh = a.bh || b.bh;
  big.comet = big.comet && small.comet;
  big.mine = a.mine || b.mine;
  if (big.tint && !small.tint) big.tint = null;
  refresh(big);
  small.dead = true;
  hooks.replaced(small, big);
  merges++;
  if (small.m >= 0.5 && (!hooks.reduceMotion || small.m > 5)) hooks.effect({ x: big.x, y: big.y, r0: big.r, t: 0, color: big.color, size: Math.min(1, small.m / big.m) });

  if (splash) {
    const lost = small.m * Math.min(0.6, 0.15 * (rv2 / vEsc2 - 1));
    const N = clamp(Math.ceil(lost / 0.25), 3, 10);
    const fm = lost / N;
    const ux = nx0 / nlen, uy = ny0 / nlen;
    let px = 0, py = 0;
    const frags = [];
    big.m -= lost; refresh(big);
    const vesc = Math.sqrt(2 * G * big.m / big.r);
    for (let k = 0; k < N; k++) {
      const ang = (k / (N - 1) - 0.5) * 2.2 + gauss() * 0.15;
      const dx = ux * Math.cos(ang) - uy * Math.sin(ang), dy = ux * Math.sin(ang) + uy * Math.cos(ang);
      const sp = vesc * rand(0.55, 1.15);
      const dist = big.r + 2.5 + rand(0, 2);
      const f = makeBody(big.x + dx * dist, big.y + dy * dist, big.vx + dx * sp, big.vy + dy * sp, fm,
        { debris: true, noTidal: true, hue: small.hue, mine: small.mine });
      px += fm * dx * sp; py += fm * dy * sp;
      frags.push(f);
    }
    // Recoil keeps total momentum the same.
    if (!big.frozen) { big.vx -= px / big.m; big.vy -= py / big.m; }
    spawnQueue.push(...frags);
  }
}

/* Pieces of the same break-up do not merge again straight away: they were
   made touching, and would otherwise clump back together on the next step. */
function kin(a, b) {
  return a.group !== 0 && a.group === b.group && simTime < a.grace && simTime < b.grace;
}

function resolveCollisions() {
  if (!collisionPairs.length) return false;
  for (let i = 0; i < collisionPairs.length; i += 2) {
    const a = collisionPairs[i], b = collisionPairs[i + 1];
    if (a.dead || b.dead || kin(a, b)) continue;
    merge(a, b);
  }
  bodies = bodies.filter(b => !b.dead);
  if (spawnQueue.length) { bodies.push(...spawnQueue); spawnQueue = []; }
  return true;
}

/* Tides. A body that strays inside a bigger body's Roche limit is stretched
   along the line to it and comes apart from both ends: material leaves from
   the face toward the host and the face away from it, and because the inner
   pieces orbit faster than the outer ones they draw out into a pair of tidal
   tails, one ahead along the orbit and one behind. The deeper it goes, the
   faster it sheds (with (roche/d)³ − 1, the strength of the tide over the
   body's own pull). Deep enough, or with most of it gone, what is left breaks
   up as a whole: a stretched clump turning with its orbit, which shears out
   into an arc rather than a line. */
const TIDE_RATE = 0.02;
function tidalCheck(dt) {
  if (!dt || bodies.length > MAX_BODIES - 30) return;
  const hosts = bodies.filter(b => b.m >= 10);
  if (!hosts.length) return;
  let changed = false;
  for (const s of bodies) {
    if (s.dead || s.debris || s.tint || s.bh || s.noTidal || s.frozen || s.m >= 200) continue;
    if (s.m < 0.5 && !s.tideM0) continue;
    let host = null, depth = 0;
    for (const h of hosts) {
      if (h === s || h.dead || h.m < 12 * s.m) continue;
      const d = len(s.x - h.x, s.y - h.y);
      const roche = (h.bh ? h.r * 3.2 : h.r * 2.0) + s.r;
      if (d < roche && d > (h.cr + s.cr) * 0.85 && roche / d > depth) { depth = roche / d; host = h; }
    }
    if (!host) continue;
    if (!s.tideM0) {
      s.tideM0 = s.m;
      hooks.flash(`${nameOf(s)} is being pulled apart by ${nameOf(host)}`);
    }
    const piece = Math.max(0.03, s.tideM0 * 0.035);
    if (depth > 1.6 || s.m - piece < 0.25 * s.tideM0 || bodies.length + spawnQueue.length > MAX_BODIES - 40) {
      breakUp(s, host);
      changed = true;
      continue;
    }
    s.tideAcc = (s.tideAcc || 0) + s.m * TIDE_RATE * (depth ** 3 - 1) * dt;
    let n = 0;
    while (s.tideAcc >= piece && n < 4 && s.m - piece >= 0.25 * s.tideM0) {
      s.tideSide = -(s.tideSide || 1);
      shedPiece(s, host, piece, s.tideSide);
      s.tideAcc -= piece; n++;
      changed = true;
    }
  }
  if (changed) { bodies = bodies.filter(b => !b.dead); bodies.push(...spawnQueue); spawnQueue = []; computeAcc(); }
}

/* One piece off the face toward the host (side −1) or away from it (+1),
   nudged off the surface; the body takes the recoil. */
function shedPiece(s, h, m, side) {
  let rx = s.x - h.x, ry = s.y - h.y;
  const d = len(rx, ry) || 1;
  rx /= d; ry /= d;
  const ux = rx * side, uy = ry * side;
  s.m -= m;
  refresh(s);
  const kick = Math.sqrt(2 * G * s.m / s.r) * 0.6;
  const off = s.r + radiusFor(m, false) * 0.35 + 0.8;
  s.group = s.id; s.grace = simTime + 40;
  const f = makeBody(s.x + ux * off, s.y + uy * off, s.vx + ux * kick, s.vy + uy * kick, m,
    { debris: true, noTidal: true, hue: s.hue, mine: s.mine, comet: s.comet, group: s.id, grace: simTime + 40 });
  s.vx -= ux * kick * m / s.m; s.vy -= uy * kick * m / s.m;
  spawnQueue.push(f);
}

/* What is left goes at once: uneven pieces in a clump stretched three to one
   along the line to the host, each moving with the body plus the turn of its
   orbit, so the inner ones run ahead, the outer ones fall behind, and the
   clump spreads into an arc. */
function breakUp(s, h) {
  let rx = s.x - h.x, ry = s.y - h.y;
  const d = len(rx, ry) || 1;
  rx /= d; ry /= d;
  const tx = -ry, ty = rx;
  const omega = (rx * (s.vy - h.vy) - ry * (s.vx - h.vx)) / d;   // the orbit's turn rate
  const room = Math.max(4, MAX_BODIES - bodies.length - spawnQueue.length - 10);
  const N = Math.min(room, clamp(Math.round(5 + s.m * 2), 6, 18));
  const masses = pieceMasses(s.m, Math.max(0.02, s.m / 60), Math.max(0.03, s.m * 0.3), N);
  const A = 1.6 * s.r + 1, B = 0.55 * s.r + 0.6;
  const group = s.id, grace = simTime + 30;
  let biggest = null;
  masses.forEach((m, i) => {
    const rr = Math.sqrt((i + 0.5) / masses.length), th = i * 2.39996;
    const oa = Math.cos(th) * rr * A, ob = Math.sin(th) * rr * B;   // along the line to the host, and across it
    const ox = rx * oa + tx * ob, oy = ry * oa + ty * ob;
    const f = makeBody(s.x + ox, s.y + oy, s.vx - omega * oy, s.vy + omega * ox, m,
      { debris: true, noTidal: true, hue: s.hue, mine: s.mine, comet: s.comet, group, grace });
    spawnQueue.push(f);
    if (!biggest) biggest = f;
  });
  hooks.replaced(s, biggest);
  s.dead = true;
  hooks.effect({ x: s.x, y: s.y, r0: s.r, t: 0, color: s.color, size: 0.6 });
  hooks.impact(s.m * omega * omega * d * d * 0.2, s.m, s.m, s.x, s.y, false, false);
  hooks.shredded(s);
  hooks.flash(`${nameOf(s)} was torn apart by ${nameOf(h)}'s tides`);
}

function step(dt) {
  const half = dt / 2;
  for (const b of bodies) { if (b.frozen) continue; b.vx += b.ax * half; b.vy += b.ay * half; b.x += b.vx * dt; b.y += b.vy * dt; }
  computeAcc();
  for (const b of bodies) { if (b.frozen) continue; b.vx += b.ax * half; b.vy += b.ay * half; }
  if (resolveCollisions()) computeAcc();
}

function cull(keep) {
  // Bodies flung far beyond everything else are dropped to keep things fast.
  if (bodies.length < 2) return;
  let M = 0, cx = 0, cy = 0;
  for (const b of bodies) { M += b.m; cx += b.x * b.m; cy += b.y * b.m; }
  cx /= M; cy /= M;
  const lim = 60000 * 60000;
  const before = bodies.length;
  bodies = bodies.filter(b => { const dx = b.x - cx, dy = b.y - cy; return dx * dx + dy * dy < lim || b === keep; });
  if (bodies.length !== before) computeAcc();
}

function strongestPull(x, y, exclude) {
  let best = null, bestA = 0;
  for (const b of bodies) {
    if (b === exclude) continue;
    const dx = b.x - x, dy = b.y - y;
    const a = b.m / (dx * dx + dy * dy + SOFT2);
    if (a > bestA) { bestA = a; best = b; }
  }
  return best;
}

function circularVelocity(host, x, y) {
  const dx = x - host.x, dy = y - host.y;
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  const v = Math.sqrt(G * host.m * d * d / Math.pow(d * d + SOFT2, 1.5));
  return { vx: host.vx + (-dy / d) * v, vy: host.vy + (dx / d) * v };
}

/* Two-body (Kepler) orbit of something of mass m at (x, y) moving at (vx, vy)
   around host h: its eccentricity vector, size, period and nearest and
   farthest distances. */
function keplerAround(h, x, y, vx, vy, m) {
  const mu = G * (h.m + m);
  const rx = x - h.x, ry = y - h.y, wx = vx - h.vx, wy = vy - h.vy;
  const r = len(rx, ry) || 1, v2 = wx * wx + wy * wy;
  const eps = v2 / 2 - mu / r;
  const rv = rx * wx + ry * wy;
  const ex = ((v2 - mu / r) * rx - rv * wx) / mu, ey = ((v2 - mu / r) * ry - rv * wy) / mu;
  const e = len(ex, ey);
  if (eps >= 0) return { host: h, bound: false, e, ex, ey };
  const a = -mu / (2 * eps);
  return { host: h, bound: true, a, e, ex, ey, period: 2 * Math.PI * Math.sqrt(a * a * a / mu), peri: a * (1 - e), apo: a * (1 + e) };
}
/* Two-body orbit of b around its strongest attractor. */
function orbitOf(b) {
  const h = strongestPull(b.x, b.y, b);
  return h ? keplerAround(h, b.x, b.y, b.vx, b.vy, b.m) : null;
}
function isBoundTo(b, h) {
  const d = len(b.x - h.x, b.y - h.y) || 1;
  return 0.5 * ((b.vx - h.vx) ** 2 + (b.vy - h.vy) ** 2) - G * (h.m + b.m) / d < 0;
}
