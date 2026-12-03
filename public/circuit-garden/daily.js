/* Circuit Garden — the daily puzzle.

   One puzzle a day, the same for everybody, dealt from the date (UTC). A
   battery and two or three LEDs are planted on a 7 × 6 board; each LED has a
   target brightness, and the player has a few resistor values (as many of
   each as they like, up to the day's parts budget) and free wire. Score: the
   fewest resistors. Par is the fewest the generator could find.

   How a day is dealt, all from one seeded random-number generator:
     1. pick the battery, the LEDs' colours and columns, and four resistor values;
     2. build a reference circuit: a network of one to three resistors feeding
        each LED (single, series, parallel, or a mix), laid out on the board;
     3. solve it with the real solver; each LED's target is its brightness
        there, ±6 % (so the puzzle is solvable by construction);
     4. for each LED, search every network of up to three resistors for the
        smallest that lands in the band, giving par; the par board is solved
        and checked too, so par is never a promise the solver has not kept;
     5. if the day came out dull (par needs only one resistor per LED) or
        anything fails, deal again from the same generator.

   verifyDaily(day, submission) replays a submitted board from scratch with
   the same code, so a server can check a claimed score: it needs only this
   file and circuit.js. A submission is { parts: [[kind, x1, y1, x2, y2, value?], …] }
   where kind is 'w' (wire) or 'r' (resistor, value in ohms). */
(function (root) {
  'use strict';
  const CG = typeof module !== 'undefined' && module.exports ? require('./circuit.js') : root.CG;

  const DAILY_W = 7, DAILY_H = 6;
  const DAILY_TOL = 0.06;
  const DAILY_SLACK = 2;           // budget = par + this
  const DAILY_MAX_PARTS = 120;     // longest submission accepted
  const DAILY_FIRST = '2026-12-02';
  const VALUES = [47, 68, 100, 150, 220, 330, 470, 680, 1000, 1500, 2200, 3300];
  const COLORS = ['red', 'yellow', 'green', 'blue'];
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function hashSeed(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const dayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

  /* Networks of resistors: a value, or { s: [...] } in series, or { p: [...] } in parallel.
     These are the shapes the canonical layout can draw in an LED's column (x) and the spare one beside it (x+1). */
  function networks(vals) {
    const out = [];
    const n = vals.length;
    for (let i = 0; i < n; i++) out.push({ t: 'one', r: [vals[i]] });
    for (let i = 0; i < n; i++) for (let j = i; j < n; j++) {
      out.push({ t: 's2', r: [vals[i], vals[j]] });
      out.push({ t: 'p2', r: [vals[i], vals[j]] });
    }
    for (let i = 0; i < n; i++) for (let j = i; j < n; j++) for (let k = j; k < n; k++) out.push({ t: 's3', r: [vals[i], vals[j], vals[k]] });
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = j; k < n; k++) {
      out.push({ t: 'sp', r: [vals[i], vals[j], vals[k]] });   // r0 then (r1 ∥ r2)
      out.push({ t: 'ps', r: [vals[i], vals[j], vals[k]] });   // r0 ∥ (r1 + r2)
    }
    return out;
  }
  const netSize = (net) => net.r.length;

  /** Lays a network between (x,0) and the LED's anode at (x,3), using column x+1 for side branches. */
  function layNetwork(net, x) {
    const P = [];
    const w = (x1, y1, x2, y2) => P.push({ k: 'wire', a: [x1, y1], b: [x2, y2] });
    const r = (v, x1, y1, x2, y2) => P.push({ k: 'res', v, a: [x1, y1], b: [x2, y2] });
    const [a, b, c] = net.r;
    switch (net.t) {
      case 'one': w(x, 0, x, 1); r(a, x, 1, x, 2); w(x, 2, x, 3); break;
      case 's2': r(a, x, 0, x, 1); r(b, x, 1, x, 2); w(x, 2, x, 3); break;
      case 's3': r(a, x, 0, x, 1); r(b, x, 1, x, 2); r(c, x, 2, x, 3); break;
      case 'p2': w(x, 0, x, 1); r(a, x, 1, x, 2); r(b, x + 1, 1, x + 1, 2); w(x, 1, x + 1, 1); w(x, 2, x + 1, 2); w(x, 2, x, 3); break;
      case 'sp': r(a, x, 0, x, 1); r(b, x, 1, x, 2); r(c, x + 1, 1, x + 1, 2); w(x, 1, x + 1, 1); w(x, 2, x + 1, 2); w(x, 2, x, 3); break;
      case 'ps': w(x, 0, x, 1); r(a, x, 1, x, 2); w(x, 2, x, 3); r(b, x + 1, 1, x + 1, 2); r(c, x + 1, 2, x + 1, 3); w(x, 1, x + 1, 1); w(x, 3, x + 1, 3); break;
    }
    return P;
  }

  /** The planted parts: the battery on the left, each LED in its column (anode up). */
  function fixedParts(p) {
    const F = [{ k: 'bat', v: p.volts, a: [0, 3], b: [0, 2], locked: true }];
    for (const L of p.leds) F.push({ k: 'led', color: L.color, id: L.id, a: [L.x, 3], b: [L.x, 4], locked: true });
    return F;
  }

  /** The rails and battery leads of the canonical layout, out to the furthest LED. */
  function rails(p) {
    const P = [];
    const w = (x1, y1, x2, y2) => P.push({ k: 'wire', a: [x1, y1], b: [x2, y2] });
    const xmax = Math.max(...p.leds.map((L) => L.x));
    w(0, 0, 0, 1); w(0, 1, 0, 2); w(0, 3, 0, 4); w(0, 4, 0, 5);
    for (let x = 0; x < xmax; x++) { w(x, 0, x + 1, 0); w(x, 5, x + 1, 5); }
    for (const L of p.leds) w(L.x, 4, L.x, 5);
    return P;
  }

  function layout(p, nets) {
    const P = rails(p);
    p.leds.forEach((L, i) => P.push(...layNetwork(nets[i], L.x)));
    return P;
  }

  /** Brightness of each LED, in percent, for a full board, or null if any LED burns out. */
  function ledPercents(parts, leds) {
    const r = CG.solveDC(parts);
    const out = [];
    for (const L of leds) {
      const i = parts.findIndex((q) => q.k === 'led' && q.id === L.id);
      const amps = r.I[i];
      if (amps > CG.LED_BURN) return null;
      out.push(100 * CG.brightness(amps));
    }
    return out;
  }
  const inBand = (pct, L) => pct >= L.lo && pct <= L.hi;

  function encode(parts) {
    return parts.filter((q) => !q.locked).map((q) => (q.k === 'res' ? ['r', q.a[0], q.a[1], q.b[0], q.b[1], q.v] : ['w', q.a[0], q.a[1], q.b[0], q.b[1]]));
  }

  function deal(rnd, day) {
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const nLed = rnd() < 0.4 ? 2 : 3;
    const volts = pick([4.5, 6, 6, 9, 9, 12]);
    const cols = nLed === 3 ? [1, 3, 5] : pick([[1, 3], [1, 5], [3, 5]]);
    // Four distinct values from a window of the list, sorted.
    const start = Math.floor(rnd() * (VALUES.length - 6));
    const window = VALUES.slice(start, start + 7);
    const vals = [];
    while (vals.length < 4) { const v = pick(window); if (!vals.includes(v)) vals.push(v); }
    vals.sort((a, b) => a - b);
    const leds = cols.map((x, i) => ({ id: 'ABC'[i], x, color: pick(volts < 6 ? ['red', 'yellow', 'green', 'red'] : COLORS) }));
    const p = { day, W: DAILY_W, H: DAILY_H, volts, values: vals, leds };

    const lib = networks(vals);
    const ref = leds.map(() => {
      const size = pick([1, 2, 2, 3]);
      const pool = lib.filter((n) => netSize(n) === size);
      return pick(pool);
    });
    const fixed = fixedParts(p);
    const refBoard = [...fixed, ...layout(p, ref)];
    const pct = ledPercents(refBoard, leds);
    if (!pct) return null;
    for (let i = 0; i < leds.length; i++) {
      if (pct[i] < 12 || pct[i] > 125) return null;
      leds[i].lo = Math.floor(pct[i] * (1 - DAILY_TOL));
      leds[i].hi = Math.ceil(pct[i] * (1 + DAILY_TOL));
    }
    // Targets should look different from one another, or the day is a copy-paste.
    for (let i = 0; i < leds.length; i++) for (let j = i + 1; j < leds.length; j++) {
      if (leds[i].color === leds[j].color && Math.abs(pct[i] - pct[j]) < 10) return null;
    }

    // Par: the smallest network per LED that lands in its band, the others left as in the reference.
    const parNets = ref.slice();
    for (let i = 0; i < leds.length; i++) {
      const sorted = lib.slice().sort((a, b) => netSize(a) - netSize(b));
      for (const net of sorted) {
        if (netSize(net) >= netSize(parNets[i])) break;
        const trial = parNets.slice(); trial[i] = net;
        const got = ledPercents([...fixed, ...layout(p, trial)], leds);
        if (got && inBand(got[i], leds[i]) && got.every((v, k) => inBand(v, leds[k]))) { parNets[i] = net; break; }
      }
    }
    const parBoard = [...fixed, ...layout(p, parNets)];
    const parPct = ledPercents(parBoard, leds);
    if (!parPct || !parPct.every((v, k) => inBand(v, leds[k]))) return null;
    p.par = parNets.reduce((s, n) => s + netSize(n), 0);
    if (p.par < nLed + 1) return null;           // every LED takes a single resistor: too easy
    p.budget = p.par + DAILY_SLACK;
    p.proof = encode(parBoard);                   // a known solution at par (verified below)
    return p;
  }

  const cache = new Map();
  /** The day's puzzle (deterministic in the date string). */
  function dailyPuzzle(day) {
    if (cache.has(day)) return cache.get(day);
    const rnd = mulberry32(hashSeed('circuit-garden ' + day));
    let p = null;
    for (let attempt = 0; attempt < 400 && !p; attempt++) {
      p = deal(rnd, day);
      if (p && !verifyAgainst(p, { parts: p.proof }).solved) p = null;
    }
    if (!p) throw new Error('no puzzle for ' + day);   // never seen; tests deal a year of days
    p.fixed = fixedParts(p);
    cache.set(day, p);
    return p;
  }

  /** Builds the parts list a submission describes, or returns a reason it is not a legal board. */
  function decode(p, sub) {
    if (!sub || !Array.isArray(sub.parts)) return { error: 'no parts' };
    if (sub.parts.length > DAILY_MAX_PARTS) return { error: 'too many parts' };
    const taken = new Set(fixedParts(p).map((q) => CG.edgeKey(q.a, q.b)));
    const out = [];
    for (const e of sub.parts) {
      if (!Array.isArray(e)) return { error: 'bad entry' };
      const [k, x1, y1, x2, y2, v] = e;
      if (k !== 'w' && k !== 'r') return { error: 'bad kind' };
      for (const c of [x1, y1, x2, y2]) if (!Number.isInteger(c)) return { error: 'bad coordinate' };
      if (x1 < 0 || x2 < 0 || y1 < 0 || y2 < 0 || x1 >= p.W || x2 >= p.W || y1 >= p.H || y2 >= p.H) return { error: 'off the board' };
      if (Math.abs(x1 - x2) + Math.abs(y1 - y2) !== 1) return { error: 'not between neighbouring dots' };
      if (k === 'r' && !p.values.includes(v)) return { error: 'resistor value not on offer' };
      const key = CG.edgeKey([x1, y1], [x2, y2]);
      if (taken.has(key)) return { error: 'two parts in one place' };
      taken.add(key);
      out.push(k === 'r' ? { k: 'res', v, a: [x1, y1], b: [x2, y2] } : { k: 'wire', a: [x1, y1], b: [x2, y2] });
    }
    return { parts: out };
  }

  function verifyAgainst(p, sub) {
    const d = decode(p, sub);
    if (d.error) return { ok: false, solved: false, reason: d.error };
    const n = d.parts.filter((q) => q.k === 'res').length;
    const board = [...fixedParts(p), ...d.parts];
    const r = CG.solveDC(board);
    const leds = p.leds.map((L) => {
      const i = board.findIndex((q) => q.k === 'led' && q.id === L.id);
      const amps = r.I[i];
      const pct = 100 * CG.brightness(amps);
      return { id: L.id, pct, burnt: amps > CG.LED_BURN, ok: amps <= CG.LED_BURN && inBand(pct, L) };
    });
    const solved = n <= p.budget && leds.every((L) => L.ok);
    return { ok: true, solved, parts: n, par: p.par, budget: p.budget, leds, reason: solved ? null : n > p.budget ? 'over budget' : 'targets not met' };
  }

  /**
   * Re-checks a submitted solution from scratch. Deterministic: the same day and
   * submission give the same answer on any machine running this code.
   * Returns { ok (well-formed), solved, parts (resistors used), par, budget, leds, reason }.
   */
  function verifyDaily(day, sub) {
    if (typeof day !== 'string' || !DATE_RE.test(day)) return { ok: false, solved: false, reason: 'bad day' };
    return verifyAgainst(dailyPuzzle(day), sub);
  }

  const DAILY = { DAILY_W, DAILY_H, DAILY_TOL, DAILY_FIRST, dayKey, hashSeed, mulberry32, networks, layNetwork, dailyPuzzle, verifyDaily, encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = DAILY;
  else root.CG_DAILY = DAILY;
})(typeof self !== 'undefined' ? self : this);
