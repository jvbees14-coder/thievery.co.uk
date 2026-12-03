/* Pinball Optics — the solver and the daily puzzle.

   One puzzle a day, the same for everybody, built from the date (UTC).

   How a day's puzzle is made (and why it is always solvable):
     1. A seeded generator puts a laser on an edge and builds a light path by
        construction: it drops the day's pieces one at a time where the beam
        actually is, at angles that send the beam somewhere useful.
     2. Targets go where that path ends. The full path (with every Fresnel
        ray) is traced and must light every target: that IS a solution, so
        the puzzle is solvable by construction.
     3. Walls and fixed pieces are scattered only on cells the solution's
        light never crosses, so they cannot spoil it; the whole solution is
        traced again to be sure.
     4. The player's pieces are taken off. The solver then searches every way
        to place ONE piece from the tray (every cell the light reaches, every
        angle). If any one piece lights everything, a wall is dropped on that
        short cut's light path and the search runs again. If it cannot be
        closed off, the day's next attempt is used.
   So par (two pieces) is exact: the construction shows two is enough and the
   exhaustive search shows one is not. check.js re-runs all of this in Node
   for a run of days and for the handmade levels.

   The search is exact for the light that matters: a piece can only change
   what happens to light that reaches it, so only cells that light of at
   least 5% strength (less, if a target is sensitive) passes through are tried. */
(function (root) {
'use strict';
const O = root.Optics || (typeof require !== 'undefined' ? require('./optics.js') : null);
const { BOARD_W: W, BOARD_H: H, STEP } = O;

/* ---------- Seeds ---------- */
function seedOf(key, salt) {
  let h = 2166136261;
  const s = `pinball-optics ${key} ${salt}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const dayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/* ---------- Board helpers ---------- */
const cellOf = (it) => (it.type === 'target' && it.fx !== undefined ? Math.floor(it.fy) * W + Math.floor(it.fx) : it.y * W + it.x);
function occupied(items) { const s = new Set(); for (const it of items) s.add(cellOf(it)); return s; }
/** Every distinct way to turn a piece (pieces with symmetry repeat themselves). */
function orientations(type) {
  const sym = O.ROT_SYM[type] || 360, out = [];
  for (let a = 0; a < sym - 1e-9; a += STEP) out.push(a);
  return out;
}
/** 'filter:red' → { type: 'filter', color: 'red' } */
function invItem(key) { const [type, color] = key.split(':'); return color ? { type, color } : { type }; }
const scene = (items) => ({ w: W, h: H, items });
/** The weakest light worth following: a twentieth of the beam, or less when a target is
    sensitive enough to notice less (it must still be able to add up to the target's need). */
function floorW(items) {
  let need = 1;
  for (const it of items) if (it.type === 'target') need = Math.min(need, it.need ?? 0.4);
  return Math.min(0.05, need / 4);
}
function solved(items, lean) {
  const sc = scene(items);
  const tr = O.trace(sc, lean ? { lean: true, minW: floorW(items) } : {});
  return { tr, ev: O.evaluate(sc, tr) };
}

/**
 * Exhaustive search for a way to light every target with at most `depth`
 * pieces from `inv` ({ key: count }). Returns the pieces, or null.
 * opts.limit caps the number of traces (for a time budget); stats.traces counts them.
 */
function search(items, inv, depth, opts = {}) {
  const stats = opts.stats || { traces: 0 };
  const limit = opts.limit || Infinity;
  const keys = Object.keys(inv);
  function dfs(cur, left, d) {
    if (stats.traces >= limit) return null;
    stats.traces++;
    const { tr, ev } = solved(cur, true);
    if (ev.all) return [];
    if (d === 0) return null;
    const occ = occupied(cur);
    const cells = [...O.rayCells(tr, W, H, floorW(cur))].filter(c => !occ.has(c));
    for (const c of cells) {
      for (const k of keys) {
        if (!left[k]) continue;
        const base = invItem(k);
        for (const a of orientations(base.type)) {
          const it = { ...base, x: c % W, y: Math.floor(c / W), a };
          left[k]--;
          const r = dfs(cur.concat([it]), left, d - 1);
          left[k]++;
          if (r) return [it, ...r];
        }
      }
    }
    return null;
  }
  for (let d = 0; d <= depth; d++) {
    const r = dfs(items, { ...inv }, d);
    if (r) return r;
    if (stats.traces >= limit) return undefined;   // ran out of budget: unknown
  }
  return null;
}

/* ---------- The daily generator ---------- */
const THEMES = ['bounce', 'spectrum', 'split', 'prism', 'filter', 'bounce', 'split'];
const TITLES = {
  bounce: 'Bank shot', spectrum: 'Rainbow split', split: 'Two ways at once', prism: 'Trapped light', filter: 'Colour key',
};
const BLURB = {
  bounce: 'Bounce the beam onto the target.',
  spectrum: 'White light in, colours out: a prism bends violet more than red. The targets want pure colour.',
  split: 'A beam splitter sends half the light on and half aside. Light both targets.',
  prism: 'Inside glass, past the critical angle, light cannot get out: it reflects completely.',
  filter: 'The target wants pure colour, and the laser is white.',
};
const DECOYS = ['mirror', 'curved', 'convex', 'concave', 'block', 'splitter', 'absorber', 'prism'];

function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
function shuffle(rng, arr) { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; }
const angleOf = (s) => Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
const segLen = (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
function angDiff(a, b) { let d = a - b; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; return Math.abs(d); }

/** Strong rays that run off the board: where the light is going next. */
function freeLegs(tr, minW = 0.3) { return tr.segs.filter(s => s.w >= minW && s.end === 'edge'); }

/** Cells a leg crosses whose centre lies close to the beam, from `from` to `to` along it. */
function cellsOnLeg(s, from, to, maxOff) {
  const L = segLen(s), ux = (s.x2 - s.x1) / L, uy = (s.y2 - s.y1) / L, out = [], seen = new Set();
  for (let d = from; d <= Math.min(to, L); d += 0.05) {
    const x = s.x1 + ux * d, y = s.y1 + uy * d, cx = Math.floor(x), cy = Math.floor(y);
    if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
    const id = cy * W + cx;
    if (seen.has(id)) continue;
    const off = Math.abs((cx + 0.5 - s.x1) * uy - (cy + 0.5 - s.y1) * ux);
    if (off <= maxOff) { seen.add(id); out.push({ id, x: cx, y: cy, d, off }); }
  }
  return out;
}

/** Puts one piece on the beam so the light goes somewhere new. */
function placeStep(rng, items, type, color, step, theme) {
  const { tr } = solved(items, false);
  let legs = freeLegs(tr);
  if (theme === 'spectrum' && type === 'mirror') legs = legs.filter(s => s.lam === 545 || !s.lam);
  if (!legs.length) return null;
  const occ = occupied(items);
  for (const leg of shuffle(rng, legs.slice())) {
    const cells = shuffle(rng, cellsOnLeg(leg, 1.4, segLen(leg) - 0.9, 0.18).filter(c => !occ.has(c.id)));
    for (const c of cells.slice(0, 10)) {
      for (const a of shuffle(rng, orientations(type))) {
        const it = { type, x: c.x, y: c.y, a, ...(color ? { color } : {}) };
        const next = items.concat([it]);
        const r = solved(next, false);
        const out = freeLegs(r.tr);
        if (!out.length || r.tr.segs.some(s => s.w >= 0.3 && s.end === 'absorb')) continue;
        if (type === 'filter') return it;
        // The light has to leave this piece in a new direction, with room to go somewhere.
        const fromHere = out.filter(s => Math.hypot(s.x1 - (c.x + 0.5), s.y1 - (c.y + 0.5)) < 0.6);
        if (!fromHere.length || fromHere.some(s => segLen(s) < 2.6)) continue;
        if (fromHere.some(s => angDiff(angleOf(s), angleOf(leg)) < 0.4)) {
          if (type !== 'splitter') continue;
        }
        if (type === 'prism' && theme === 'spectrum') {
          const lams = new Set(fromHere.map(s => s.lam));
          if (lams.size < 6) continue;
          const angs = fromHere.map(angleOf);
          const spread = Math.max(...angs.map(x => angDiff(x, angs[0])));
          if (spread < 0.08) continue;
        }
        // "Trapped light": the prism must turn the beam by total internal reflection, all colours together.
        if (type === 'prism' && theme !== 'spectrum') {
          if (!r.tr.events.some(e => e.kind === 'tir')) continue;
          if (new Set(fromHere.map(s => angleOf(s).toFixed(3))).size !== 1) continue;
        }
        if (type === 'splitter' && fromHere.length < 2) continue;
        return it;
      }
    }
  }
  return null;
}

/** Targets where the built path ends. */
function placeTargets(rng, theme, items, filterColor) {
  const { tr } = solved(items, false);
  const occ = occupied(items);
  const targets = [];
  const legs = freeLegs(tr, 0.2);
  const take = (it) => { targets.push(it); occ.add(cellOf(it)); };
  if (theme === 'spectrum') {
    // A small pure target on the middle of the red pair, and one on the blue pair.
    for (const [color, lams] of shuffle(rng, [['red', [610, 650]], ['blue', [440, 470]]])) {
      const a = legs.find(s => s.lam === lams[0]), b = legs.find(s => s.lam === lams[1]);
      if (!a || !b) return null;
      let ok = false;
      for (let d = Math.min(segLen(a), segLen(b)) - 0.5; d >= 3; d -= 0.25) {
        const ua = d / segLen(a), ub = d / segLen(b);
        const fx = ((a.x1 + (a.x2 - a.x1) * ua) + (b.x1 + (b.x2 - b.x1) * ub)) / 2;
        const fy = ((a.y1 + (a.y2 - a.y1) * ua) + (b.y1 + (b.y2 - b.y1) * ub)) / 2;
        const t = { type: 'target', x: Math.floor(fx), y: Math.floor(fy), fx, fy, r: 0.13, color, pure: true };
        if (occ.has(cellOf(t))) continue;
        const r = solved(items.concat(targets, [t]), false);
        if (!r.ev.lit[r.ev.lit.length - 1]) continue;
        take(t); ok = true; break;
      }
      if (!ok) return null;
    }
    return targets;
  }
  const laser = items[0];
  const color = theme === 'filter' ? filterColor : laser.color === 'white' ? 'any' : laser.color;
  const strong = legs.filter(s => s.w >= 0.4);
  const chosen = theme === 'filter' ? strong.slice(0, 1) : strong;
  if (!chosen.length || chosen.length > 2) return null;
  for (const leg of chosen) {
    const L = segLen(leg);
    const cells = cellsOnLeg(leg, Math.min(2.2, L - 0.6), L - 0.5, 0.5).filter(c => !occ.has(c.id));
    if (!cells.length) return null;
    // Prefer far along the leg; snap to the cell centre when the beam passes close to it.
    const c = cells[cells.length - 1 - Math.floor(rng() * Math.min(3, cells.length))];
    const t = { type: 'target', x: c.x, y: c.y, color, ...(theme === 'filter' ? { pure: true } : {}) };
    if (c.off > 0.14) {
      const ux = (leg.x2 - leg.x1) / L, uy = (leg.y2 - leg.y1) / L;
      const d = (c.x + 0.5 - leg.x1) * ux + (c.y + 0.5 - leg.y1) * uy;
      t.fx = leg.x1 + ux * d; t.fy = leg.y1 + uy * d;
      if (Math.floor(t.fx) !== c.x || Math.floor(t.fy) !== c.y) continue;
    }
    take(t);
  }
  if (targets.length !== chosen.length) return null;
  return targets;
}

function buildAttempt(day, attempt, theme) {
  const rng = makeRng(seedOf(day, 'attempt ' + attempt));
  // The laser, on an edge, pointing in.
  const side = Math.floor(rng() * 4);
  const along = (n) => 1 + Math.floor(rng() * (n - 2));
  const laser = side === 0 ? { x: 0, y: along(H), a: 0 } : side === 1 ? { x: W - 1, y: along(H), a: 180 } : side === 2 ? { x: along(W), y: 0, a: 90 } : { x: along(W), y: H - 1, a: 270 };
  const colour = theme === 'spectrum' || theme === 'filter' ? 'white' : pick(rng, theme === 'prism' ? ['red', 'green', 'blue', 'white'] : ['red', 'green', 'blue']);
  Object.assign(laser, { type: 'laser', color: colour, fixed: true });
  let items = [laser];
  // The pieces the solution uses, in order along the beam. Some days a fixed bumper sits on the way.
  const filterColor = pick(rng, ['red', 'green', 'blue']);
  let steps;
  if (theme === 'bounce') steps = [['mirror'], [rng() < 0.35 ? 'curved' : 'mirror']];
  else if (theme === 'spectrum') steps = [['mirror'], ['prism']];
  else if (theme === 'split') steps = [['splitter'], ['mirror']];
  else if (theme === 'prism') steps = rng() < 0.5 ? [['prism'], ['mirror']] : [['mirror'], ['prism']];
  else steps = shuffle(rng, [['filter', filterColor], ['mirror']]);
  steps = steps.map(s => ({ type: s[0], color: s[1], fixed: false }));
  if (theme !== 'spectrum' && rng() < 0.55) steps.splice(Math.floor(rng() * (steps.length + 1)), 0, { type: 'mirror', fixed: true });
  const solution = [];
  for (const st of steps) {
    const it = placeStep(rng, items, st.type, st.color, st, theme);
    if (!it) return null;
    if (st.fixed) it.fixed = true; else solution.push(it);
    items.push(it);
  }
  const targets = placeTargets(rng, theme, items, filterColor);
  if (!targets) return null;
  items = items.concat(targets);
  let r = solved(items, false);
  if (!r.ev.all) return null;
  // Cells the solution's light (and its pieces and targets) use: nothing may go there.
  const protect = O.rayCells(r.tr, W, H, 0.02);
  for (const it of items) protect.add(cellOf(it));
  const fixedPieces = items.filter(it => it.type !== 'target' && it !== laser && !solution.includes(it));
  const base = [laser, ...fixedPieces, ...targets];
  const freeCell = () => {
    const occ = occupied(base.concat(solution));
    const free = [];
    for (let c = 0; c < W * H; c++) if (!occ.has(c) && !protect.has(c)) free.push(c);
    return free.length ? pick(rng, free) : -1;
  };
  const nWalls = 3 + Math.floor(rng() * 5);
  for (let i = 0; i < nWalls; i++) { const c = freeCell(); if (c >= 0) base.push({ type: 'wall', x: c % W, y: Math.floor(c / W) }); }
  const nDecor = Math.floor(rng() * 3);
  for (let i = 0; i < nDecor; i++) {
    const c = freeCell(); if (c < 0) break;
    const type = pick(rng, ['mirror', 'mirror', 'absorber', 'block']);
    base.push({ type, x: c % W, y: Math.floor(c / W), a: pick(rng, orientations(type)), fixed: true });
  }
  r = solved(base.concat(solution), false);
  if (!r.ev.all) return null;
  // The tray: what the solution used, plus one piece it did not.
  const inv = {};
  const keyOf = (it) => (it.color && it.type === 'filter' ? `filter:${it.color}` : it.type);
  for (const it of solution) inv[keyOf(it)] = (inv[keyOf(it)] || 0) + 1;
  const decoy = pick(rng, DECOYS.filter(d => !inv[d]));
  inv[decoy] = (inv[decoy] || 0) + 1;
  // Nothing lit with no pieces, and no single piece does it.
  if (solved(base, false).ev.all) return null;
  let carved = 0;
  for (;;) {
    const one = search(base, inv, 1);
    if (!one) break;
    if (++carved > 8) return null;
    const rr = solved(base.concat(one), true);
    const occ = occupied(base.concat(solution));
    const cand = [...O.rayCells(rr.tr, W, H, floorW(base))].filter(c => !protect.has(c) && !occ.has(c));
    if (!cand.length) return null;
    const c = pick(rng, cand);
    base.push({ type: 'wall', x: c % W, y: Math.floor(c / W) });
    if (!solved(base.concat(solution), false).ev.all) return null;
  }
  return { base, solution, inv, carved };
}

const FALLBACK = {
  base: [{ type: 'laser', x: 0, y: 1, a: 0, color: 'red', fixed: true }, { type: 'wall', x: 6, y: 1 }, { type: 'target', x: 10, y: 6, color: 'red' }],
  solution: [{ type: 'mirror', x: 3, y: 1, a: 135 }, { type: 'mirror', x: 3, y: 6, a: 135 }],
  inv: { mirror: 2, prism: 1 },
};

const dailyCache = new Map();
/** The day's puzzle. The same everywhere for the same date. */
function dailyPuzzle(day) {
  if (dailyCache.has(day)) return dailyCache.get(day);
  const theme = THEMES[Math.floor(makeRng(seedOf(day, 'theme'))() * THEMES.length)];
  let built = null, attempt = 0;
  for (; attempt < 40 && !built; attempt++) built = buildAttempt(day, attempt, theme);
  const used = built ? theme : 'bounce';
  built = built || FALLBACK;
  const p = {
    day, theme: used, title: TITLES[used], blurb: BLURB[used], par: built.solution.length,
    items: built.base.map(it => ({ ...it, fixed: true })), inv: built.inv, solution: built.solution, attempts: attempt,
  };
  dailyCache.set(day, p);
  return p;
}

const API = { seedOf, makeRng, dayKey, search, orientations, invItem, occupied, cellOf, solved, dailyPuzzle, THEMES, TITLES };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else root.Daily = API;
})(typeof self !== 'undefined' ? self : globalThis);
