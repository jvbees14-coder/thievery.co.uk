/* Cellular Garden — the engines, rules and RLE.

   Loaded by the page (for rules and RLE), by worker.js (which runs the
   garden) and by node (for the tests). Nothing here touches the DOM.

   Two engines, one interface:
     - HashLife, for two-state rules (Life, HighLife, Seeds, Day & Night...).
       The plane is a quadtree whose identical squares are stored once, and
       each square remembers its own future, so repeating patterns cost almost
       nothing and it can leap 2^J generations in one step.
     - TileLife, for multi-state "Generations" rules (Brian's Brain, Star
       Wars). Sparse 32x32 tiles; only tiles with life in or next to them are
       stepped. The challenge checker uses it too, for every rule.

   The plane is unbounded in both (HashLife grows its root; tiles are keyed by
   their coordinates). y grows downwards. */
(function (root) {
'use strict';

/* ================= Rules ================= */

/** Parses B/S notation ("B3/S23", "B2/S/C3", "23/3", "/2/3", "b36s23").
    Returns { b, s (arrays of 9 booleans), states, text } or throws. */
function parseRule(input) {
  const t = String(input || '').trim().replace(/\s+/g, '');
  if (!t) throw new Error('Type a rule such as B3/S23.');
  let b = '', s = '', c = 2;
  if (/[bs]/i.test(t)) {
    const bm = t.match(/b([0-8]*)/i), sm = t.match(/s([0-8]*)/i), cm = t.match(/(?:c|g)(\d+)/i);
    if (!bm || !sm) throw new Error('A rule needs both a B part and an S part, like B3/S23.');
    b = bm[1]; s = sm[1]; if (cm) c = +cm[1];
    const rest = t.replace(/b[0-8]*/i, '').replace(/s[0-8]*/i, '').replace(/(?:c|g)\d+/i, '').replace(/\//g, '');
    if (rest) throw new Error(`"${rest}" isn't part of B/S notation.`);
  } else {
    const parts = t.split('/');
    if (parts.length < 2 || parts.length > 3 || parts.some((p, i) => i < 2 && !/^[0-8]*$/.test(p))) throw new Error('Use B/S notation, like B3/S23.');
    s = parts[0]; b = parts[1]; if (parts[2] !== undefined) c = +parts[2];
  }
  if (!Number.isInteger(c) || c < 2 || c > 25) throw new Error('States (the C part) must be between 2 and 25.');
  if (b.includes('0')) throw new Error('B0 rules aren\'t supported: empty space would come alive everywhere at once.');
  const B = Array(9).fill(false), S = Array(9).fill(false);
  for (const ch of b) B[+ch] = true;
  for (const ch of s) S[+ch] = true;
  const digits = (arr) => arr.map((v, i) => (v ? i : '')).join('');
  const text = `B${digits(B)}/S${digits(S)}` + (c > 2 ? `/C${c}` : '');
  return { b: B, s: S, states: c, text };
}

/* ================= HashLife ================= */

const HL_MAX_CAP = 1 << 22;   // about 140 MB of nodes; beyond that a step gives up rather than eat the device

class HashLife {
  constructor(rule) {
    this.cap = 0;
    this._alloc(1 << 16);
    this.J = 0;
    this.gen = 0;
    this.snaps = new Map();
    this.nextSnap = 1;
    this.setRule(rule);
    this.root = this.empty(3);
  }

  /* ---- storage ---- */
  _alloc(cap) {
    const old = this.cap ? { NW: this.NW, NE: this.NE, SW: this.SW, SE: this.SE, RES: this.RES, LEV: this.LEV, POP: this.POP, count: this.count } : null;
    this.NW = new Int32Array(cap); this.NE = new Int32Array(cap);
    this.SW = new Int32Array(cap); this.SE = new Int32Array(cap);
    this.RES = new Int32Array(cap).fill(-1);
    this.NEXT = new Int32Array(cap);
    this.LEV = new Uint8Array(cap);
    this.POP = new Float64Array(cap);
    this.hmask = cap * 2 - 1;
    this.HT = new Int32Array(cap * 2).fill(-1);
    this.cap = cap;
    if (old) {
      this.NW.set(old.NW); this.NE.set(old.NE); this.SW.set(old.SW); this.SE.set(old.SE);
      this.RES.set(old.RES); this.LEV.set(old.LEV); this.POP.set(old.POP);
      this.count = old.count;
      for (let n = 2; n < this.count; n++) {
        const h = this._hash(this.NW[n], this.NE[n], this.SW[n], this.SE[n]);
        this.NEXT[n] = this.HT[h]; this.HT[h] = n;
      }
    } else {
      // Nodes 0 and 1 are the dead and the live cell (level 0).
      this.count = 2;
      this.POP[1] = 1;
      this.E = [0];
    }
  }
  _hash(a, b, c, d) {
    let h = Math.imul(a, 0x9E3779B1) ^ Math.imul(b + 0x7F4A7C15, 0x85EBCA77) ^ Math.imul(c + 0x2545F491, 0xC2B2AE3D) ^ Math.imul(d + 0x165667B1, 0x27D4EB2F);
    h ^= h >>> 15; h = Math.imul(h, 0x2C1B3C6D); h ^= h >>> 12;
    return h & this.hmask;
  }
  join(a, b, c, d) {
    let h = this._hash(a, b, c, d);
    for (let n = this.HT[h]; n !== -1; n = this.NEXT[n]) {
      if (this.NW[n] === a && this.NE[n] === b && this.SW[n] === c && this.SE[n] === d) return n;
    }
    if (this.count >= this.cap) {
      if (this.cap >= HL_MAX_CAP) throw new Error('memory');
      this._alloc(this.cap * 2);
      h = this._hash(a, b, c, d);
    }
    const n = this.count++;
    this.NW[n] = a; this.NE[n] = b; this.SW[n] = c; this.SE[n] = d;
    this.LEV[n] = this.LEV[a] + 1;
    this.POP[n] = this.POP[a] + this.POP[b] + this.POP[c] + this.POP[d];
    this.RES[n] = -1;
    this.NEXT[n] = this.HT[h]; this.HT[h] = n;
    return n;
  }
  empty(k) {
    while (this.E.length <= k) { const e = this.E[this.E.length - 1]; this.E.push(this.join(e, e, e, e)); }
    return this.E[k];
  }
  /** Copies everything still reachable into fresh storage; snapshots survive with new ids. */
  gc() {
    const o = { NW: this.NW, NE: this.NE, SW: this.SW, SE: this.SE, count: this.count };
    const map = new Int32Array(o.count).fill(-1);
    map[0] = 0; map[1] = 1;
    let cap = 1 << 16;
    while (cap < this.count / 2 && cap < HL_MAX_CAP) cap *= 2;
    this.cap = 0;
    this._alloc(cap);
    const copy = (n) => {
      if (map[n] >= 0) return map[n];
      const r = this.join(copy(o.NW[n]), copy(o.NE[n]), copy(o.SW[n]), copy(o.SE[n]));
      map[n] = r;
      return r;
    };
    this.root = copy(this.root);
    for (const s of this.snaps.values()) s.root = copy(s.root);
  }

  /* ---- rule and step size ---- */
  setRule(rule) {
    this.rule = rule;
    const lut = new Uint8Array(65536);
    for (let i = 0; i < 65536; i++) {
      let out = 0;
      for (let q = 0; q < 4; q++) {
        const cx = 1 + (q & 1), cy = 1 + (q >> 1);
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && (i >> ((cy + dy) * 4 + cx + dx)) & 1) n++;
        }
        const alive = (i >> (cy * 4 + cx)) & 1;
        if (alive ? rule.s[n] : rule.b[n]) out |= 1 << q;
      }
      lut[i] = out;
    }
    this.LUT = lut;
    this.RES.fill(-1, 0, this.count);
  }
  setStep(J) {
    J = Math.max(0, Math.min(40, J | 0));
    if (J === this.J) return;
    this.J = J;
    this.RES.fill(-1, 0, this.count);
  }

  /* ---- the algorithm ---- */
  _leaf(n) {
    const NW = this.NW, NE = this.NE, SW = this.SW, SE = this.SE;
    const a = NW[n], b = NE[n], c = SW[n], d = SE[n];
    const bits =
      NW[a] | NE[a] << 1 | NW[b] << 2 | NE[b] << 3 |
      SW[a] << 4 | SE[a] << 5 | SW[b] << 6 | SE[b] << 7 |
      NW[c] << 8 | NE[c] << 9 | NW[d] << 10 | NE[d] << 11 |
      SW[c] << 12 | SE[c] << 13 | SW[d] << 14 | SE[d] << 15;
    const o = this.LUT[bits];
    return this.join(o & 1, (o >> 1) & 1, (o >> 2) & 1, (o >> 3) & 1);
  }
  _center(x) {
    return this.join(this.SE[this.NW[x]], this.SW[this.NE[x]], this.NE[this.SW[x]], this.NW[this.SE[x]]);
  }
  /** The centre half of node n, min(2^J, 2^(level-2)) generations on. */
  res(n) {
    const cached = this.RES[n];
    if (cached >= 0) return cached;
    const k = this.LEV[n];
    let r;
    if (this.POP[n] === 0) r = this.empty(k - 1);
    else if (k === 2) r = this._leaf(n);
    else {
      const a = this.NW[n], b = this.NE[n], c = this.SW[n], d = this.SE[n];
      const n01 = this.join(this.NE[a], this.NW[b], this.SE[a], this.SW[b]);
      const n10 = this.join(this.SW[a], this.SE[a], this.NW[c], this.NE[c]);
      const n11 = this.join(this.SE[a], this.SW[b], this.NE[c], this.NW[d]);
      const n12 = this.join(this.SW[b], this.SE[b], this.NW[d], this.NE[d]);
      const n21 = this.join(this.NE[c], this.NW[d], this.SE[c], this.SW[d]);
      const r00 = this.res(a), r01 = this.res(n01), r02 = this.res(b);
      const r10 = this.res(n10), r11 = this.res(n11), r12 = this.res(n12);
      const r20 = this.res(c), r21 = this.res(n21), r22 = this.res(d);
      const q0 = this.join(r00, r01, r10, r11), q1 = this.join(r01, r02, r11, r12);
      const q2 = this.join(r10, r11, r20, r21), q3 = this.join(r11, r12, r21, r22);
      if (this.J >= k - 2) r = this.join(this.res(q0), this.res(q1), this.res(q2), this.res(q3));
      else r = this.join(this._center(q0), this._center(q1), this._center(q2), this._center(q3));
    }
    this.RES[n] = r;
    return r;
  }
  expand(n) {
    const k = this.LEV[n];
    const a = this.NW[n], b = this.NE[n], c = this.SW[n], d = this.SE[n];
    const e = this.empty(k - 1);
    return this.join(this.join(e, e, e, a), this.join(e, e, b, e), this.join(e, c, e, e), this.join(d, e, e, e));
  }
  _innerHalf(n) {
    const P = this.POP, a = this.NW[n], b = this.NE[n], c = this.SW[n], d = this.SE[n];
    return P[this.NW[a]] + P[this.NE[a]] + P[this.SW[a]] === 0 &&
      P[this.NW[b]] + P[this.NE[b]] + P[this.SE[b]] === 0 &&
      P[this.NW[c]] + P[this.SW[c]] + P[this.SE[c]] === 0 &&
      P[this.NE[d]] + P[this.SW[d]] + P[this.SE[d]] === 0;
  }
  /** Advances 2^J generations. */
  step() {
    if (this.count > this.cap * 0.75 && this.cap >= 1 << 20) this.gc();
    if (this.POP[this.root] === 0) { this.gen += 2 ** this.J; return; }
    let r = this.root;
    while (this.LEV[r] < this.J + 2 || this.LEV[r] < 3 || !this._innerHalf(r)) r = this.expand(r);
    r = this.expand(r);
    this.root = this.res(r);
    this.gen += 2 ** this.J;
  }
  get population() { return this.POP[this.root]; }

  /* ---- cells ---- */
  _half() { return 2 ** (this.LEV[this.root] - 1); }
  _cover(minX, minY, maxX, maxY) {
    while (minX < -this._half() || minY < -this._half() || maxX >= this._half() || maxY >= this._half()) this.root = this.expand(this.root);
  }
  get(x, y) {
    const h = this._half();
    if (x < -h || y < -h || x >= h || y >= h) return 0;
    let n = this.root; x += h; y += h;
    for (let k = this.LEV[n]; k > 0; k--) {
      const hh = 2 ** (k - 1);
      if (y < hh) n = x < hh ? this.NW[n] : this.NE[n];
      else n = x < hh ? this.SW[n] : this.SE[n];
      if (x >= hh) x -= hh;
      if (y >= hh) y -= hh;
      if (this.POP[n] === 0) return 0;
    }
    return n;
  }
  _set(n, x, y, v, k) {
    if (k === 0) return v ? 1 : 0;
    const hh = 2 ** (k - 1);
    const a = this.NW[n], b = this.NE[n], c = this.SW[n], d = this.SE[n];
    if (y < hh) {
      if (x < hh) return this.join(this._set(a, x, y, v, k - 1), b, c, d);
      return this.join(a, this._set(b, x - hh, y, v, k - 1), c, d);
    }
    if (x < hh) return this.join(a, b, this._set(c, x, y - hh, v, k - 1), d);
    return this.join(a, b, c, this._set(d, x - hh, y - hh, v, k - 1));
  }
  set(x, y, v) {
    this._cover(x, y, x, y);
    const h = this._half();
    this.root = this._set(this.root, x + h, y + h, v ? 1 : 0, this.LEV[this.root]);
  }
  _union(a, b) {
    if (a === b || this.POP[b] === 0) return a;
    if (this.POP[a] === 0) return b;
    if (this.LEV[a] === 0) return 1;
    return this.join(this._union(this.NW[a], this.NW[b]), this._union(this.NE[a], this.NE[b]), this._union(this.SW[a], this.SW[b]), this._union(this.SE[a], this.SE[b]));
  }
  /** Adds many live cells at once (flat [x0,y0,x1,y1,...]); far faster than set() for big patterns. */
  addCells(xy) {
    if (!xy.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < xy.length; i += 2) {
      const x = xy[i], y = xy[i + 1];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    this._cover(minX, minY, maxX, maxY);
    const h = this._half(), k = this.LEV[this.root];
    const n = xy.length / 2;
    const X = new Float64Array(n), Y = new Float64Array(n);
    for (let i = 0; i < n; i++) { X[i] = xy[2 * i] + h; Y[i] = xy[2 * i + 1] + h; }
    let idx = new Int32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    const build = (ids, x0, y0, lev) => {
      if (!ids.length) return this.empty(lev);
      if (lev === 0) return 1;
      const hh = 2 ** (lev - 1);
      const q = [[], [], [], []];
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        q[(X[id] >= x0 + hh ? 1 : 0) + (Y[id] >= y0 + hh ? 2 : 0)].push(id);
      }
      return this.join(build(q[0], x0, y0, lev - 1), build(q[1], x0 + hh, y0, lev - 1), build(q[2], x0, y0 + hh, lev - 1), build(q[3], x0 + hh, y0 + hh, lev - 1));
    };
    const t = build(idx, 0, 0, k);
    idx = null;
    this.root = this._union(this.root, t);
  }
  clear() { this.root = this.empty(3); this.gen = 0; }
  /** Live cells as flat [x,y,state,...], up to limit cells; inside rect if given. */
  cells(limit = 4e6, rect = null) {
    const out = [];
    const walk = (n, x, y, k) => {
      if (this.POP[n] === 0 || out.length >= limit * 3) return;
      const size = 2 ** k;
      if (rect && (x >= rect.x + rect.w || y >= rect.y + rect.h || x + size <= rect.x || y + size <= rect.y)) return;
      if (k === 0) { out.push(x, y, 1); return; }
      const hh = size / 2;
      walk(this.NW[n], x, y, k - 1); walk(this.NE[n], x + hh, y, k - 1);
      walk(this.SW[n], x, y + hh, k - 1); walk(this.SE[n], x + hh, y + hh, k - 1);
    };
    const h = this._half();
    walk(this.root, -h, -h, this.LEV[this.root]);
    return out;
  }
  bbox() {
    if (this.POP[this.root] === 0) return null;
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const walk = (n, x, y, k) => {
      if (this.POP[n] === 0) return;
      const size = 2 ** k;
      if (x >= b.x0 && y >= b.y0 && x + size - 1 <= b.x1 && y + size - 1 <= b.y1) return;
      if (k === 0) { b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y); return; }
      const hh = size / 2;
      walk(this.NW[n], x, y, k - 1); walk(this.NE[n], x + hh, y, k - 1);
      walk(this.SW[n], x, y + hh, k - 1); walk(this.SE[n], x + hh, y + hh, k - 1);
    };
    const h = this._half();
    walk(this.root, -h, -h, this.LEV[this.root]);
    return b;
  }
  /** Draws the view into a byte buffer: one byte per block of 2^m x 2^m cells.
      0 = empty, 1 = a live cell (when m = 0), 64..255 = how full the block is. */
  render(v) {
    return renderInto(v, (m, bx0, by0, bw, bh, buf) => {
      const B = 2 ** m, X0 = bx0 * B, Y0 = by0 * B, X1 = (bx0 + bw) * B, Y1 = (by0 + bh) * B;
      const P = this.POP;
      const walk = (n, x, y, k) => {
        if (P[n] === 0) return;
        const size = 2 ** k;
        if (x >= X1 || y >= Y1 || x + size <= X0 || y + size <= Y0) return;
        if (k <= m) {
          const i = (Math.floor(y / B) - by0) * bw + (Math.floor(x / B) - bx0);
          const val = m === 0 ? 1 : 64 + Math.min(191, Math.round(191 * Math.sqrt(P[n] / (B * B))));
          if (val > buf[i]) buf[i] = val;
          return;
        }
        const hh = size / 2;
        walk(this.NW[n], x, y, k - 1); walk(this.NE[n], x + hh, y, k - 1);
        walk(this.SW[n], x, y + hh, k - 1); walk(this.SE[n], x + hh, y + hh, k - 1);
      };
      const h = this._half();
      walk(this.root, -h, -h, this.LEV[this.root]);
    });
  }
  snapshot() { const id = this.nextSnap++; this.snaps.set(id, { root: this.root, gen: this.gen }); return id; }
  restore(id) { const s = this.snaps.get(id); if (!s) return false; this.root = s.root; this.gen = s.gen; return true; }
  drop(id) { this.snaps.delete(id); }
}

/** Shared by both engines: works out the block size and buffer for a view, then lets the engine fill it. */
function renderInto(v, fill) {
  const m = v.cell >= 1 ? 0 : Math.ceil(Math.log2(1 / v.cell) - 1e-9);
  const B = 2 ** m;
  const bx0 = Math.floor(v.x0 / B), by0 = Math.floor(v.y0 / B);
  const bw = Math.min(4096, Math.ceil(v.w / (v.cell * B)) + 2), bh = Math.min(4096, Math.ceil(v.h / (v.cell * B)) + 2);
  const buf = new Uint8Array(bw * bh);
  fill(m, bx0, by0, bw, bh, buf);
  return { buf, bw, bh, bx0, by0, block: B };
}

/* ================= TileLife (Generations, any number of states) ================= */

const TS = 32, TSH = 5, TM = TS - 1;
const tkey = (tx, ty) => (tx + 0x8000) * 0x10000 + (ty + 0x8000);

class TileLife {
  constructor(rule) {
    this.tiles = new Map();   // key -> { tx, ty, c: Uint8Array(1024), pop, fire }
    this.gen = 0;
    this.pool = [];
    this.snaps = new Map();
    this.nextSnap = 1;
    this.pad = new Uint8Array((TS + 2) * (TS + 2));
    this.col = new Uint8Array((TS + 2) * TS);
    this.setRule(rule);
  }
  setRule(rule) {
    this.rule = rule;
    this.states = rule.states;
    this.B = rule.b.map(Boolean); this.S = rule.s.map(Boolean);
  }
  setStep() {}
  _arr() { return this.pool.pop() || new Uint8Array(TS * TS); }
  get(x, y) {
    const t = this.tiles.get(tkey(x >> TSH, y >> TSH));
    return t ? t.c[((y & TM) << TSH) | (x & TM)] : 0;
  }
  set(x, y, v) {
    v = Math.max(0, Math.min(this.states - 1, v | 0));
    const k = tkey(x >> TSH, y >> TSH);
    let t = this.tiles.get(k);
    if (!t) {
      if (!v) return;
      const c = this._arr(); c.fill(0);
      t = { tx: x >> TSH, ty: y >> TSH, c, pop: 0, fire: 0 };
      this.tiles.set(k, t);
    }
    const i = ((y & TM) << TSH) | (x & TM), old = t.c[i];
    if (old === v) return;
    t.c[i] = v;
    t.pop += (v ? 1 : 0) - (old ? 1 : 0);
    t.fire += (v === 1 ? 1 : 0) - (old === 1 ? 1 : 0);
    if (!t.pop) { this.pool.push(t.c); this.tiles.delete(k); }
  }
  addCells(xy, states) {
    for (let i = 0, j = 0; i < xy.length; i += 2, j++) this.set(xy[i], xy[i + 1], states ? states[j] : 1);
  }
  clear() { for (const t of this.tiles.values()) this.pool.push(t.c); this.tiles.clear(); this.gen = 0; }
  get population() { let p = 0; for (const t of this.tiles.values()) p += t.pop; return p; }

  step() {
    const todo = new Map();
    for (const [k, t] of this.tiles) {
      todo.set(k, t);
      if (t.fire) {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const kk = tkey(t.tx + dx, t.ty + dy);
          if (!todo.has(kk)) todo.set(kk, this.tiles.get(kk) || { tx: t.tx + dx, ty: t.ty + dy, c: null, pop: 0, fire: 0 });
        }
      }
    }
    const next = new Map();
    const pad = this.pad, col = this.col, W = TS + 2, B = this.B, S = this.S, C = this.states;
    for (const [k, t] of todo) {
      // Which cells are firing (state 1), with a one-cell border from the neighbours.
      pad.fill(0);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const n = dx || dy ? this.tiles.get(tkey(t.tx + dx, t.ty + dy)) : t;
        if (!n || !n.fire) continue;
        const c = n.c;
        const x0 = dx < 0 ? TM : 0, x1 = dx > 0 ? 0 : TM, y0 = dy < 0 ? TM : 0, y1 = dy > 0 ? 0 : TM;
        for (let y = y0; y <= y1; y++) {
          const py = y + 1 + dy * TS, row = y << TSH;
          for (let x = x0; x <= x1; x++) if (c[row | x] === 1) pad[py * W + x + 1 + dx * TS] = 1;
        }
      }
      // Column sums of three rows, then rows of three columns.
      for (let y = 0; y < TS; y++) {
        const r0 = y * W, r1 = r0 + W, r2 = r1 + W, o = y * W;
        for (let x = 0; x < W; x++) col[o + x] = pad[r0 + x] + pad[r1 + x] + pad[r2 + x];
      }
      const cur = t.c;
      let out = null, pop = 0, fire = 0;
      for (let y = 0; y < TS; y++) {
        const o = y * W, prow = (y + 1) * W;
        for (let x = 0; x < TS; x++) {
          const s = cur ? cur[(y << TSH) | x] : 0;
          let ns;
          if (s === 0) {
            const n = col[o + x] + col[o + x + 1] + col[o + x + 2];
            if (!n || !B[n]) continue;
            ns = 1;
          } else if (s === 1) {
            const n = col[o + x] + col[o + x + 1] + col[o + x + 2] - 1;
            ns = S[n] ? 1 : (C > 2 ? 2 : 0);
          } else ns = s + 1 >= C ? 0 : s + 1;
          if (!ns) continue;
          if (!out) { out = this._arr(); out.fill(0); }
          out[(y << TSH) | x] = ns;
          pop++;
          if (ns === 1) fire++;
        }
      }
      if (out) next.set(k, { tx: t.tx, ty: t.ty, c: out, pop, fire });
    }
    for (const t of this.tiles.values()) this.pool.push(t.c);
    if (this.pool.length > 4096) this.pool.length = 4096;
    this.tiles = next;
    this.gen++;
  }

  cells(limit = 4e6, rect = null) {
    const out = [];
    for (const t of this.tiles.values()) {
      const bx = t.tx << TSH, by = t.ty << TSH;
      if (rect && (bx >= rect.x + rect.w || by >= rect.y + rect.h || bx + TS <= rect.x || by + TS <= rect.y)) continue;
      for (let i = 0; i < TS * TS; i++) {
        const s = t.c[i];
        if (!s) continue;
        const x = bx + (i & TM), y = by + (i >> TSH);
        if (rect && (x < rect.x || y < rect.y || x >= rect.x + rect.w || y >= rect.y + rect.h)) continue;
        out.push(x, y, s);
        if (out.length >= limit * 3) return out;
      }
    }
    return out;
  }
  bbox() {
    if (!this.tiles.size) return null;
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const t of this.tiles.values()) {
      const bx = t.tx << TSH, by = t.ty << TSH;
      if (bx >= b.x0 && by >= b.y0 && bx + TM <= b.x1 && by + TM <= b.y1) continue;
      for (let i = 0; i < TS * TS; i++) {
        if (!t.c[i]) continue;
        const x = bx + (i & TM), y = by + (i >> TSH);
        if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x;
        if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
      }
    }
    return b;
  }
  render(v) {
    return renderInto(v, (m, bx0, by0, bw, bh, buf) => {
      const B = 2 ** m, X0 = bx0 * B, Y0 = by0 * B, X1 = (bx0 + bw) * B, Y1 = (by0 + bh) * B;
      const acc = m ? new Float32Array(bw * bh) : null;
      for (const t of this.tiles.values()) {
        const tx = t.tx << TSH, ty = t.ty << TSH;
        if (tx >= X1 || ty >= Y1 || tx + TS <= X0 || ty + TS <= Y0) continue;
        if (m >= TSH) { acc[(Math.floor(ty / B) - by0) * bw + (Math.floor(tx / B) - bx0)] += t.pop; continue; }
        for (let i = 0; i < TS * TS; i++) {
          const s = t.c[i];
          if (!s) continue;
          const x = tx + (i & TM), y = ty + (i >> TSH);
          if (x < X0 || y < Y0 || x >= X1 || y >= Y1) continue;
          const j = (Math.floor(y / B) - by0) * bw + (Math.floor(x / B) - bx0);
          if (m) acc[j]++; else buf[j] = s;
        }
      }
      if (m) for (let i = 0; i < acc.length; i++) if (acc[i]) buf[i] = 64 + Math.min(191, Math.round(191 * Math.sqrt(acc[i] / (B * B))));
    });
  }
  snapshot() {
    const id = this.nextSnap++;
    const copy = new Map();
    for (const [k, t] of this.tiles) copy.set(k, { tx: t.tx, ty: t.ty, c: t.c.slice(), pop: t.pop, fire: t.fire });
    this.snaps.set(id, { tiles: copy, gen: this.gen });
    return id;
  }
  restore(id) {
    const s = this.snaps.get(id);
    if (!s) return false;
    for (const t of this.tiles.values()) this.pool.push(t.c);
    this.tiles = new Map();
    for (const [k, t] of s.tiles) this.tiles.set(k, { tx: t.tx, ty: t.ty, c: t.c.slice(), pop: t.pop, fire: t.fire });
    this.gen = s.gen;
    return true;
  }
  drop(id) { this.snaps.delete(id); }
}

/** The right engine for a rule. */
function makeEngine(rule) { return rule.states > 2 ? new TileLife(rule) : new HashLife(rule); }

/* ================= RLE ================= */

/** Reads RLE (two-state b/o or multi-state ./A-X) or plaintext (.cells).
    Returns { xy: [x,y,...], st: [state,...], rule: text|null, name, w, h }. */
function parseRLE(text) {
  text = String(text || '').replace(/\r/g, '');
  const lines = text.split('\n');
  let rule = null, name = '';
  const body = [];
  let isRLE = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line[0] === '#') {
      if (/^#N\s/.test(line)) name = line.slice(3).trim();
      else if (/^#r\s/.test(line)) rule = line.slice(3).trim();
      continue;
    }
    if (/^x\s*=/.test(line)) {
      isRLE = true;
      const m = line.match(/rule\s*=\s*([^,\s]+)/i);
      if (m) rule = m[1];
      continue;
    }
    if (line[0] === '!' && !isRLE) { if (/^!Name:/i.test(line)) name = line.slice(6).trim(); continue; }
    body.push(line);
  }
  const xy = [], st = [];
  const joined = body.join('');
  const plain = !isRLE && body.length && body.every(l => /^[.Oo*]+$/.test(l));
  if (plain) {
    body.forEach((l, y) => { for (let x = 0; x < l.length; x++) if (l[x] !== '.') { xy.push(x, y); st.push(1); } });
  } else {
    if (!/[bo.A-X$!]/.test(joined)) throw new Error('That doesn\'t look like RLE.');
    let x = 0, y = 0, run = '', prefix = '';
    for (let i = 0; i < joined.length; i++) {
      const ch = joined[i];
      if (ch >= '0' && ch <= '9') { run += ch; continue; }
      const n = run ? parseInt(run, 10) : 1;
      run = '';
      if (ch === '!') break;
      if (ch === '$') { y += n; x = 0; continue; }
      if (ch >= 'p' && ch <= 'y') { prefix = ch; run = String(n === 1 ? '' : n); continue; }
      let s;
      if (ch === 'b' || ch === '.') s = 0;
      else if (ch === 'o') s = 1;
      else if (ch >= 'A' && ch <= 'X') s = prefix ? 24 * (prefix.charCodeAt(0) - 111) + ch.charCodeAt(0) - 64 : ch.charCodeAt(0) - 64;
      else if (/\s/.test(ch)) continue;
      else throw new Error(`Unexpected "${ch}" in the RLE.`);
      prefix = '';
      if (n > 1e6 || xy.length > 1e7) throw new Error('That pattern is too big to load here.');
      if (s) for (let j = 0; j < n; j++) { xy.push(x + j, y); st.push(s); }
      x += n;
    }
  }
  if (!xy.length) throw new Error('No live cells in that pattern.');
  let w = 0, h = 0;
  for (let i = 0; i < xy.length; i += 2) { w = Math.max(w, xy[i] + 1); h = Math.max(h, xy[i + 1] + 1); }
  return { xy, st, rule, name, w, h };
}

/** Writes cells (flat [x,y,state,...]) as RLE with a header line. */
function writeRLE(cells, ruleText, states, name) {
  if (!cells.length) return `x = 0, y = 0, rule = ${ruleText}\n!\n`;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < cells.length; i += 3) {
    x0 = Math.min(x0, cells[i]); x1 = Math.max(x1, cells[i]);
    y0 = Math.min(y0, cells[i + 1]); y1 = Math.max(y1, cells[i + 1]);
  }
  const rows = new Map();
  for (let i = 0; i < cells.length; i += 3) {
    const y = cells[i + 1] - y0;
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push([cells[i] - x0, cells[i + 2]]);
  }
  const multi = states > 2;
  const sym = (s) => (s === 0 ? (multi ? '.' : 'b') : multi ? String.fromCharCode(64 + s) : 'o');
  const tokens = [];
  const put = (n, ch) => tokens.push((n > 1 ? n : '') + ch);
  let pendingRows = 0;
  const ys = [...rows.keys()].sort((a, b) => a - b);
  let lastY = 0;
  for (const y of ys) {
    pendingRows += y - lastY;
    if (pendingRows) { put(pendingRows, '$'); pendingRows = 0; }
    lastY = y;
    const r = rows.get(y).sort((a, b) => a[0] - b[0]);
    let x = 0;
    for (let i = 0; i < r.length;) {
      const [cx, s] = r[i];
      if (cx > x) put(cx - x, sym(0));
      let j = i + 1;
      while (j < r.length && r[j][0] === r[j - 1][0] + 1 && r[j][1] === s) j++;
      put(j - i, sym(s));
      x = r[j - 1][0] + 1;
      i = j;
    }
  }
  tokens.push('!');
  let out = '', line = '';
  for (const t of tokens) {
    if (line.length + t.length > 70) { out += line + '\n'; line = ''; }
    line += t;
  }
  out += line + '\n';
  const head = (name ? `#N ${name}\n` : '') + `#C Made in Cellular Garden\nx = ${x1 - x0 + 1}, y = ${y1 - y0 + 1}, rule = ${ruleText}\n`;
  return head + out;
}

const api = { parseRule, HashLife, TileLife, makeEngine, parseRLE, writeRLE };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else Object.assign(root, { CGLife: api });
})(typeof self !== 'undefined' ? self : this);
