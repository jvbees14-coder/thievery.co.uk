/* Circuit Garden — the circuit solver.

   A board is a list of parts. Every part sits on one edge of the grid, between
   two neighbouring dots a and b:

     wire  — an ideal conductor
     bat   — a battery: an ideal source of v volts with BAT_R ohms inside it;
             a is its − terminal and b its + terminal
     res   — a resistor of v ohms
     led   — a light-emitting diode of a colour; a is the anode, b the cathode
     sw    — a switch, closed when `on`
     pot   — a potentiometer wired as a variable resistor: 1 + pos·max ohms
     cap   — a capacitor of v farads, holding the voltage vc

   For every part, "a → b" is the way conventional current goes through it when
   it is doing its job, and every current this file reports is measured a → b.

   How it is solved (the way SPICE does it, cut down to size):
     1. Wires and closed switches join dots into nets (union-find).
     2. Each separate island of the circuit gets its own 0 V reference: the −
        terminal of its first battery.
     3. Modified nodal analysis: one unknown per net voltage, plus one per
        battery for the current through it. The matrix is small and dense and
        is solved by Gaussian elimination with partial pivoting.
     4. LEDs follow the Shockley diode equation, I = Is·(e^(V/(n·Vt)) − 1). It
        is not linear, so it is solved by Newton's method, re-linearising every
        LED at each step and limiting how far its voltage may jump (SPICE's
        pnjlim), until nothing moves by more than a nanovolt.
     5. Capacitors use backward Euler: over a step dt a capacitor behaves like
        a conductance C/dt in parallel with a current source holding its old
        voltage. In a DC (steady state) solve a capacitor is an open circuit.
     6. Ideal wires carry whatever current the parts push into them. Where
        wires form loops, the split is found by treating every wire as the
        same small resistance (which is what real wire is).

   Runs in the browser (as window.CG) and in Node (module.exports). */
(function (root) {
  'use strict';

  const VT = 0.025852;            // thermal voltage kT/q at 300 K, volts
  const LED_N = 2;                // ideality factor of an LED
  const NVT = LED_N * VT;
  const GMIN = 1e-9;              // a whisper of conductance from every net to 0 V, so nothing floats
  const LED_RATED = 0.020;        // 20 mA: full brightness
  const LED_BURN = 0.030;         // 30 mA: past this an LED burns out
  const BAT_R = 0.5;              // internal resistance of a battery, ohms
  const POT_MIN = 1;              // a potentiometer never goes below 1 ohm (the wiper's own resistance)
  const SHORT_AMPS = 1;           // a battery delivering more than this is shorted

  // Forward voltage at 20 mA for each colour. Bigger photon energy, bigger drop.
  const LED_COLORS = {
    red:    { vf: 1.85, hex: '#ff5d52', rgb: '255,93,82',   emoji: '🔴', name: 'red' },
    yellow: { vf: 2.00, hex: '#ffd447', rgb: '255,212,71',  emoji: '🟡', name: 'yellow' },
    green:  { vf: 2.15, hex: '#57f287', rgb: '87,242,135',  emoji: '🟢', name: 'green' },
    blue:   { vf: 2.95, hex: '#58a6ff', rgb: '88,166,255',  emoji: '🔵', name: 'blue' },
  };
  for (const c of Object.values(LED_COLORS)) {
    c.is = LED_RATED / Math.expm1(c.vf / NVT);                 // saturation current giving vf at 20 mA
    c.vcrit = NVT * Math.log(NVT / (Math.SQRT2 * c.is));
  }

  const pk = (x, y) => y * 128 + x;
  const edgeKey = (a, b) => {
    const ka = pk(a[0], a[1]), kb = pk(b[0], b[1]);
    return ka < kb ? ka + ':' + kb : kb + ':' + ka;
  };
  const isLink = (p) => p.k === 'wire' || (p.k === 'sw' && p.on);
  const potR = (p) => POT_MIN + Math.max(0, Math.min(1, p.pos)) * p.max;
  const partKey = (p) => {
    switch (p.k) {
      case 'res': return 'res:' + p.v;
      case 'bat': return 'bat:' + p.v;
      case 'cap': return 'cap:' + p.v;
      case 'pot': return 'pot:' + p.max;
      case 'led': return 'led:' + p.color;
      default: return p.k;
    }
  };

  /* ---------- the linear solve ---------- */

  /** Solves A·x = z in place (A is n×n, row-major). Returns false if singular. */
  function gaussSolve(A, z, n) {
    for (let c = 0; c < n; c++) {
      let piv = c, best = Math.abs(A[c * n + c]);
      for (let r = c + 1; r < n; r++) {
        const v = Math.abs(A[r * n + c]);
        if (v > best) { best = v; piv = r; }
      }
      if (best < 1e-300) return false;
      if (piv !== c) {
        for (let k = c; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[piv * n + k]; A[piv * n + k] = t; }
        const t = z[c]; z[c] = z[piv]; z[piv] = t;
      }
      const d = A[c * n + c];
      for (let r = c + 1; r < n; r++) {
        const f = A[r * n + c] / d;
        if (f === 0) continue;
        for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
        z[r] -= f * z[c];
      }
    }
    for (let r = n - 1; r >= 0; r--) {
      let s = z[r];
      for (let k = r + 1; k < n; k++) s -= A[r * n + k] * z[k];
      z[r] = s / A[r * n + r];
    }
    return true;
  }

  /* ---------- netlist ---------- */

  /** Turns parts into nets and elements. Burnt LEDs and open switches join nothing. */
  function build(parts) {
    const ptIndex = new Map(), pts = [];
    const pid = (p) => {
      const k = pk(p[0], p[1]);
      let i = ptIndex.get(k);
      if (i === undefined) { i = pts.length; ptIndex.set(k, i); pts.push(p); }
      return i;
    };
    const np = parts.length;
    const pa = new Int32Array(np), pb = new Int32Array(np);
    for (let i = 0; i < np; i++) { pa[i] = pid(parts[i].a); pb[i] = pid(parts[i].b); }

    const uf = new Int32Array(pts.length);
    for (let i = 0; i < uf.length; i++) uf[i] = i;
    const find = (i) => { while (uf[i] !== i) { uf[i] = uf[uf[i]]; i = uf[i]; } return i; };
    for (let i = 0; i < np; i++) if (isLink(parts[i])) uf[find(pa[i])] = find(pb[i]);

    const netOfPt = new Int32Array(pts.length);
    const rootNet = new Map();
    let nNet = 0;
    for (let i = 0; i < pts.length; i++) {
      const r = find(i);
      let n = rootNet.get(r);
      if (n === undefined) { n = nNet++; rootNet.set(r, n); }
      netOfPt[i] = n;
    }

    // Elements: everything that is not a link and does conduct.
    const elems = [];
    for (let i = 0; i < np; i++) {
      const p = parts[i];
      if (p.k === 'wire' || p.k === 'sw') continue;
      if (p.k === 'led' && p.burnt) continue;
      elems.push({ i, k: p.k, na: netOfPt[pa[i]], nb: netOfPt[pb[i]] });
    }

    // Islands of nets joined by elements; each island's reference is its first battery's − terminal.
    const iu = new Int32Array(nNet);
    for (let i = 0; i < nNet; i++) iu[i] = i;
    const ifind = (i) => { while (iu[i] !== i) { iu[i] = iu[iu[i]]; i = iu[i]; } return i; };
    for (const e of elems) iu[ifind(e.na)] = ifind(e.nb);
    const islandRef = new Map();
    for (const e of elems) if (e.k === 'bat') { const r = ifind(e.na); if (!islandRef.has(r)) islandRef.set(r, e.na); }
    for (let n = 0; n < nNet; n++) { const r = ifind(n); if (!islandRef.has(r)) islandRef.set(r, n); }
    const isRef = new Uint8Array(nNet);
    for (const n of islandRef.values()) isRef[n] = 1;

    const nodeOf = new Int32Array(nNet);
    let nNode = 0;
    for (let n = 0; n < nNet; n++) nodeOf[n] = isRef[n] ? -1 : nNode++;
    let nBat = 0;
    for (const e of elems) {
      e.ua = nodeOf[e.na]; e.ub = nodeOf[e.nb];
      if (e.k === 'bat') e.row = nNode + nBat++;
    }
    return { parts, pts, ptIndex, pa, pb, netOfPt, nNet, nodeOf, nNode, nBat, elems };
  }

  function pnjlim(vnew, vold, c) {
    if (vnew > c.vcrit && Math.abs(vnew - vold) > 2 * NVT) {
      if (vold > 0) {
        const arg = 1 + (vnew - vold) / NVT;
        vnew = arg > 0 ? vold + NVT * Math.log(arg) : c.vcrit;
      } else {
        vnew = NVT * Math.log(vnew / NVT);
      }
    }
    return vnew;
  }

  function ledI(c, vd) {
    const x = vd / NVT;
    if (x > 90) { const e = Math.exp(90); return c.is * (e * (1 + (x - 90)) - 1); }
    return c.is * Math.expm1(x);
  }
  function ledG(c, vd) {
    const x = vd / NVT;
    return c.is / NVT * Math.exp(Math.min(x, 90));
  }

  /**
   * One solve. dt = 0 is DC (capacitors open); dt > 0 is a backward-Euler step
   * from each capacitor's vc. guess carries LED voltages over from last time.
   * Returns net voltages, each part's current a→b and voltage a−b.
   */
  function solveCkt(ckt, dt, guess) {
    const { parts, elems, nNode, nBat, nodeOf, nNet } = ckt;
    const n = nNode + nBat;
    const leds = elems.filter((e) => e.k === 'led');
    const vd = new Float64Array(leds.length);
    if (guess && guess.length === leds.length) vd.set(guess);
    const A = new Float64Array(n * n), z = new Float64Array(n);
    let x = new Float64Array(n);
    const volt = (u) => (u < 0 ? 0 : x[u]);
    let iters = 0, converged = false;
    const maxIt = leds.length ? 300 : 1;

    for (; iters < maxIt; iters++) {
      A.fill(0); z.fill(0);
      const stampG = (ua, ub, g) => {
        if (ua >= 0) A[ua * n + ua] += g;
        if (ub >= 0) A[ub * n + ub] += g;
        if (ua >= 0 && ub >= 0) { A[ua * n + ub] -= g; A[ub * n + ua] -= g; }
      };
      const stampI = (ua, ub, i) => {     // a current i flowing from a to b through the element
        if (ua >= 0) z[ua] -= i;
        if (ub >= 0) z[ub] += i;
      };
      for (let u = 0; u < nNode; u++) A[u * n + u] += GMIN;
      let li = 0;
      for (const e of elems) {
        const p = parts[e.i];
        if (e.k === 'res') stampG(e.ua, e.ub, 1 / p.v);
        else if (e.k === 'pot') stampG(e.ua, e.ub, 1 / potR(p));
        else if (e.k === 'cap') {
          if (dt > 0) { const g = p.v / dt; stampG(e.ua, e.ub, g); stampI(e.ua, e.ub, -g * (p.vc || 0)); }
        } else if (e.k === 'bat') {
          const r = e.row;
          // I flows a → b inside the battery (− to +), so it is positive while the battery
          // delivers current, and the terminal voltage sags: V(b) − V(a) + BAT_R·I = v.
          if (e.ub >= 0) { A[e.ub * n + r] -= 1; A[r * n + e.ub] += 1; }
          if (e.ua >= 0) { A[e.ua * n + r] += 1; A[r * n + e.ua] -= 1; }
          A[r * n + r] += BAT_R;
          z[r] = p.v;
        } else if (e.k === 'led') {
          const c = LED_COLORS[p.color];
          const v = vd[li++];
          const g = ledG(c, v) + GMIN;
          stampG(e.ua, e.ub, g);
          stampI(e.ua, e.ub, ledI(c, v) - g * v + GMIN * v);
        }
      }
      if (!gaussSolve(A, z, n)) break;
      let dmax = 0;
      for (let k = 0; k < nNode; k++) dmax = Math.max(dmax, Math.abs(z[k] - x[k]));
      x = z.slice();
      if (!leds.length) { converged = true; iters++; break; }
      let limited = false, dvd = 0;
      li = 0;
      for (const e of leds) {
        const c = LED_COLORS[parts[e.i].color];
        const vnew = volt(e.ua) - volt(e.ub), vold = vd[li];
        const v = pnjlim(vnew, vold, c);
        if (v !== vnew) limited = true;
        dvd = Math.max(dvd, Math.abs(v - vold));
        vd[li++] = v;
      }
      if (!limited && dvd < 1e-9 && dmax < 1e-7 && iters > 0) { converged = true; iters++; break; }
    }

    const netV = new Float64Array(nNet);
    for (let k = 0; k < nNet; k++) netV[k] = volt(nodeOf[k]);
    const np = parts.length;
    const I = new Float64Array(np), V = new Float64Array(np);
    for (let i = 0; i < np; i++) V[i] = netV[ckt.netOfPt[ckt.pa[i]]] - netV[ckt.netOfPt[ckt.pb[i]]];
    let li = 0;
    for (const e of elems) {
      const p = parts[e.i];
      if (e.k === 'res') I[e.i] = V[e.i] / p.v;
      else if (e.k === 'pot') I[e.i] = V[e.i] / potR(p);
      else if (e.k === 'cap') I[e.i] = dt > 0 ? p.v / dt * (V[e.i] - (p.vc || 0)) : 0;
      else if (e.k === 'bat') I[e.i] = x[e.row];
      else if (e.k === 'led') { I[e.i] = ledI(LED_COLORS[p.color], vd[li]); li++; }
    }
    linkCurrents(ckt, I);
    return { netV, I, V, iters, converged, guess: vd };
  }

  /** Currents in wires and closed switches, by KCL with every link the same small resistance. */
  function linkCurrents(ckt, I) {
    const { parts, pa, pb, netOfPt, pts } = ckt;
    const inj = new Float64Array(pts.length);
    const byNet = new Map();
    for (let i = 0; i < parts.length; i++) {
      if (isLink(parts[i])) {
        const n = netOfPt[pa[i]];
        if (!byNet.has(n)) byNet.set(n, []);
        byNet.get(n).push(i);
      } else {
        inj[pa[i]] -= I[i];     // the part draws I out of its a dot …
        inj[pb[i]] += I[i];     // … and delivers it to its b dot
      }
    }
    for (const links of byNet.values()) {
      if (links.length === 1) {           // a single wire: whatever enters one end leaves the other
        const i = links[0];
        I[i] = inj[pa[i]];
        continue;
      }
      const local = new Map();
      for (const i of links) for (const q of [pa[i], pb[i]]) if (!local.has(q)) local.set(q, local.size);
      const m = local.size - 1;           // the first dot is held at 0
      const L = new Float64Array(m * m), b = new Float64Array(m);
      for (const [q, j] of local) if (j > 0) b[j - 1] = inj[q];
      for (const i of links) {
        const u = local.get(pa[i]) - 1, v = local.get(pb[i]) - 1;
        if (u >= 0) L[u * m + u] += 1;
        if (v >= 0) L[v * m + v] += 1;
        if (u >= 0 && v >= 0) { L[u * m + v] -= 1; L[v * m + u] -= 1; }
      }
      if (m > 0) gaussSolve(L, b, m);
      for (const i of links) {
        const u = local.get(pa[i]) - 1, v = local.get(pb[i]) - 1;
        I[i] = (u >= 0 ? b[u] : 0) - (v >= 0 ? b[v] : 0);
      }
    }
  }

  /** Steady-state (DC) solve of a list of parts. */
  function solveDC(parts) {
    const ckt = build(parts);
    const r = solveCkt(ckt, 0, null);
    r.ckt = ckt;
    return r;
  }

  /** Voltage at a dot (relative to its island's 0 V), or NaN if nothing touches it. */
  function pointVoltage(res, p) {
    const i = res.ckt.ptIndex.get(pk(p[0], p[1]));
    return i === undefined ? NaN : res.netV[res.ckt.netOfPt[i]];
  }

  /* ---------- time-stepped simulation ---------- */

  class Sim {
    constructor(parts) { this.parts = parts; this.t = 0; this.guess = null; this.rebuild(); }
    rebuild() { this.ckt = build(this.parts); this.guess = null; this.last = null; }
    hasCaps() { return this.parts.some((p) => p.k === 'cap'); }
    /** One step (dt > 0) or a DC solve (dt = 0). Burns out overdriven LEDs; returns the result. */
    step(dt) {
      const r = solveCkt(this.ckt, dt, this.guess);
      this.guess = r.guess;
      r.ckt = this.ckt;
      if (dt > 0) {
        for (const e of this.ckt.elems) if (e.k === 'cap') this.parts[e.i].vc = r.V[e.i];
        this.t += dt;
      }
      const burnt = [];
      for (const e of this.ckt.elems) {
        if (e.k === 'led' && r.I[e.i] > LED_BURN) { this.parts[e.i].burnt = true; burnt.push({ part: this.parts[e.i], amps: r.I[e.i] }); }
      }
      if (burnt.length) this.rebuild();
      r.burnt = burnt;
      this.last = r;
      return r;
    }
  }

  /* ---------- boards written as text ---------- */

  /**
   * A board as text, one string per row. Dots sit at even rows and columns
   * ('.' or 'o'; a capital letter there names a test point). Between them:
   * '-' or '|' is a wire, ' ' is nothing, any other letter is a part from key.
   * A key entry's dir ('r','l','u','d') says which way a → b points.
   */
  function parseBoard(rows, key) {
    const parts = [], points = {};
    const H = (rows.length + 1) >> 1;
    let W = 0;
    for (const row of rows) W = Math.max(W, (row.length + 1) >> 1);
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        const ch = rows[r][c];
        if (ch === ' ' || ch === '.' || ch === 'o') continue;
        const evR = r % 2 === 0, evC = c % 2 === 0;
        if (evR && evC) { points[ch] = [c / 2, r / 2]; continue; }
        if (!evR && !evC) continue;
        const p = evR ? [(c - 1) / 2, r / 2] : [c / 2, (r - 1) / 2];
        const q = evR ? [(c + 1) / 2, r / 2] : [c / 2, (r + 1) / 2];
        if (ch === '-' || ch === '|') { parts.push({ k: 'wire', a: p, b: q }); continue; }
        const spec = key && key[ch];
        if (!spec) throw new Error(`Board letter '${ch}' has no key`);
        const fwd = !spec.dir || spec.dir === 'r' || spec.dir === 'd';
        const part = { ...spec, a: fwd ? p : q, b: fwd ? q : p };
        delete part.dir;
        parts.push(part);
      }
    }
    return { W, H, parts, points };
  }

  /* ---------- goals ---------- */

  const clonePart = (p) => ({ ...p, a: p.a.slice(), b: p.b.slice() });
  const fresh = (parts, set) => parts.map((p) => {
    const q = clonePart(p);
    q.burnt = false;
    q.vc = 0;
    if (q.k === 'sw' && q.id && set && q.id in set) q.on = !!set[q.id];
    return q;
  });
  const brightness = (amps) => Math.max(0, amps) / LED_RATED;
  const ledById = (parts, id) => parts.findIndex((p) => p.k === 'led' && p.id === id);

  function runTransient(parts, phases, dt) {
    const sim = new Sim(parts);
    let r = null, burnt = null;
    for (const ph of phases) {
      if (ph.set) { for (const p of parts) if (p.k === 'sw' && p.id in ph.set) p.on = !!ph.set[p.id]; sim.rebuild(); }
      const steps = Math.round(ph.t / dt);
      for (let s = 0; s < steps; s++) {
        r = sim.step(dt);
        if (r.burnt.length && !burnt) burnt = r.burnt[0].part.id || '?';
      }
    }
    return { r, burnt };
  }

  /**
   * Checks a level's goals against a board. Every goal is worked out afresh,
   * from new LEDs and empty capacitors, for each switch setting it names.
   * Goal forms:
   *   { set: {S:true}, leds: {A:[lo,hi]}, volts: {P:[lo,hi]} }   steady state
   *   { type:'hold', sw, led, on, after, min }   LED still ≥ min `after` s once sw opens (after `on` s closed)
   *   { type:'delay', sw, led, at, max }         LED still ≤ max `at` s after sw closes
   */
  function checkGoals(level, parts, points, nPlaced = 0) {
    const rows = [];
    for (const g of level.goals) {
      if (g.type === 'hold' || g.type === 'delay') {
        const ps = fresh(parts, { [g.sw]: g.type === 'delay' ? false : true });
        const li = ledById(ps, g.led);
        const phases = g.type === 'hold'
          ? [{ t: g.on, set: { [g.sw]: true } }, { t: g.after, set: { [g.sw]: false } }]
          : [{ t: g.at, set: { [g.sw]: true } }];
        const { r, burnt } = li < 0 ? { r: null, burnt: null } : runTransient(ps, phases, 0.001);
        const b = r && li >= 0 ? brightness(r.I[li]) : 0;
        const ok = !burnt && li >= 0 && (g.type === 'hold' ? b >= g.min : b <= g.max);
        rows.push({ goal: g, kind: g.type, id: g.led, value: b, ok, burnt });
        continue;
      }
      const ps = fresh(parts, g.set);
      const r = solveDC(ps);
      let burnt = null;
      ps.forEach((p, i) => { if (p.k === 'led' && r.I[i] > LED_BURN && !burnt) burnt = p.id || '?'; });
      for (const id of Object.keys(g.leds || {})) {
        const [lo, hi] = g.leds[id];
        const li = ledById(ps, id);
        const b = li < 0 ? 0 : brightness(r.I[li]);
        rows.push({ goal: g, kind: 'led', id, set: g.set, value: b, lo, hi, ok: !burnt && b >= lo && b <= hi, burnt });
      }
      for (const id of Object.keys(g.volts || {})) {
        const [lo, hi] = g.volts[id];
        const v = points && points[id] ? pointVoltage(r, points[id]) : NaN;
        rows.push({ goal: g, kind: 'volt', id, set: g.set, value: v, lo, hi, ok: !burnt && v >= lo && v <= hi, burnt });
      }
    }
    if (level.maxParts != null) {
      rows.push({ kind: 'parts', value: nPlaced, hi: level.maxParts, ok: nPlaced <= level.maxParts });
    }
    return { ok: rows.every((r) => r.ok), rows };
  }

  /** A level's board: its size, the planted parts (locked), the starting parts and the test points. */
  function levelBoard(level) {
    const m = parseBoard(level.map, level.key);
    const fixed = m.parts.map((p) => ({ ...p, locked: true }));
    const taken = new Set(fixed.map((p) => edgeKey(p.a, p.b)));
    const start = level.start ? parseBoard(level.start, level.key).parts.filter((p) => !taken.has(edgeKey(p.a, p.b))) : [];
    return { W: m.W, H: m.H, fixed, start, points: m.points };
  }

  /** Parts in `parts` that are not planted, checked against the level's inventory. Returns a problem or null. */
  function inventoryProblem(level, placed) {
    const have = countParts(placed);
    for (const k of Object.keys(have)) if (have[k] > (level.inv[k] || 0)) return `too many ${k}`;
    return null;
  }

  /** How many of each kind of part (bar wires) a list holds, by partKey. */
  function countParts(parts) {
    const n = {};
    for (const p of parts) if (p.k !== 'wire') n[partKey(p)] = (n[partKey(p)] || 0) + 1;
    return n;
  }

  /* ---------- labels ---------- */

  function fmtOhms(r) {
    if (r >= 1e6) return +(r / 1e6).toPrecision(3) + ' MΩ';
    if (r >= 1000) return +(r / 1000).toPrecision(3) + ' kΩ';
    return +r.toPrecision(3) + ' Ω';
  }
  function fmtFarads(c) {
    if (c >= 1e-3 && c < 1) return Math.round(c * 1e6) + ' µF';
    if (c >= 1e-6) return +(c * 1e6).toPrecision(3) + ' µF';
    return +(c * 1e9).toPrecision(3) + ' nF';
  }
  function fmtAmps(i) {
    const a = Math.abs(i);
    if (a >= 1) return i.toFixed(2) + ' A';
    if (a >= 1e-3) return (i * 1e3).toFixed(a >= 0.1 ? 0 : 1) + ' mA';
    if (a >= 1e-6) return (i * 1e6).toFixed(0) + ' µA';
    return '0 A';
  }
  function fmtVolts(v) { return (Math.abs(v) < 0.005 ? 0 : v).toFixed(2) + ' V'; }

  // Resistor colour code: black … white.
  const BAND = ['#1b1b1b', '#7a4a21', '#d8312b', '#f08a1c', '#f2d21b', '#3aa64a', '#2f6fdc', '#8a4fd0', '#8d8d8d', '#f4f4f4'];
  function resistorBands(r) {
    const e = Math.floor(Math.log10(r) + 1e-9) - 1;
    const sig = Math.round(r / 10 ** e);
    return [BAND[Math.floor(sig / 10) % 10], BAND[sig % 10], BAND[Math.max(0, e)] , '#c9a13b'];
  }

  const CG = {
    VT, NVT, LED_N, GMIN, LED_RATED, LED_BURN, BAT_R, POT_MIN, SHORT_AMPS, LED_COLORS,
    pk, edgeKey, isLink, potR, partKey, gaussSolve, build, solveCkt, solveDC, pointVoltage,
    ledI, Sim, parseBoard, checkGoals, countParts, levelBoard, inventoryProblem, brightness, clonePart,
    fmtOhms, fmtFarads, fmtAmps, fmtVolts, resistorBands,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = CG;
  else root.CG = CG;
})(typeof self !== 'undefined' ? self : this);
