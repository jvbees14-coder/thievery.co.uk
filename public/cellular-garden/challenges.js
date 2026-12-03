/* Cellular Garden — challenges, the daily puzzle, and the checks that mark them.

   Every challenge is checked by running it: the cells you planted inside the
   dashed bed (plus any cells the puzzle gives you) go into a fresh TileLife and
   the check looks at what grows. The checker runs in its own worker, so the
   answer never depends on how fast the page animates it.

   The daily puzzle is worked out from the date (UTC), so everybody gets the
   same one. It is a score attack: its par is the best of a fixed set of random
   plantings drawn from the same seed, so par is always reachable and the same
   for everyone. Beat par to keep your streak. */
(function (root) {
'use strict';
const L = typeof module !== 'undefined' && module.exports ? require('./life.js') : root.CGLife;

/* ---------- seeded randomness (same idea as Pocket Universe's daily) ---------- */
function seedOf(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const dayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/* ---------- a small simulator for checks ---------- */
class Sim {
  constructor(ruleText, xy, st) {
    this.rule = L.parseRule(ruleText);
    this.e = new L.TileLife(this.rule);
    this.e.addCells(xy, st);
  }
  get gen() { return this.e.gen; }
  get pop() { return this.e.population; }
  to(g) { while (this.e.gen < g) this.e.step(); return this; }
  cells(rect) { return this.e.cells(4e6, rect); }
  key() {
    const c = this.e.cells(), a = [];
    for (let i = 0; i < c.length; i += 3) a.push(c[i] + ',' + c[i + 1] + ',' + c[i + 2]);
    return a.sort().join(';');
  }
  /** The cells as a key relative to their own top-left corner, plus that corner. */
  shape() {
    const c = this.e.cells();
    let x0 = Infinity, y0 = Infinity;
    for (let i = 0; i < c.length; i += 3) { x0 = Math.min(x0, c[i]); y0 = Math.min(y0, c[i + 1]); }
    const a = [];
    for (let i = 0; i < c.length; i += 3) a.push((c[i] - x0) + ',' + (c[i + 1] - y0) + ',' + c[i + 2]);
    return { key: a.sort().join(';'), x0, y0 };
  }
  /** Live cells at least d cells outside the box (Chebyshev distance). */
  farFrom(box, d) {
    const c = this.e.cells();
    let n = 0;
    for (let i = 0; i < c.length; i += 3) {
      const dx = Math.max(box.x - c[i], c[i] - (box.x + box.w - 1), 0);
      const dy = Math.max(box.y - c[i + 1], c[i + 1] - (box.y + box.h - 1), 0);
      if (Math.max(dx, dy) >= d) n++;
    }
    return n;
  }
}

/** Runs until the population settles into a short repeat (or dies); returns the
    generation it settled at, capped. Gliders flying off count as settled. */
function lifespan(sim, cap, trace) {
  const pops = [sim.pop];
  const W = 120, P = 30;
  while (sim.gen < cap + W) {
    sim.to(sim.gen + 1);
    pops.push(sim.pop);
    if (trace && sim.gen % 10 === 0) trace.push(sim.pop);
    const g = sim.gen;
    if (g < W || g % 10) continue;
    for (let p = 1; p <= P; p++) {
      let ok = true;
      for (let i = g - W; i + p <= g; i++) if (pops[i] !== pops[i + p]) { ok = false; break; }
      if (!ok) continue;
      let t = g - W;
      while (t > 0 && pops[t - 1] === pops[t - 1 + p]) t--;
      return Math.min(t, cap);
    }
  }
  return cap;
}

/* ---------- handcrafted challenges ---------- */
const LIFE = 'B3/S23';
const block = (x, y) => [x, y, x + 1, y, x, y + 1, x + 1, y + 1];
// A glider heading down and to the right, its top-left at (x, y).
const gliderSE = (x, y) => [x + 1, y, x + 2, y + 1, x, y + 2, x + 1, y + 2, x + 2, y + 2];

const CHALLENGES = [
  {
    id: 'blink', title: 'Make it blink', rule: LIFE, budget: 3, box: { x: 0, y: 0, w: 5, h: 5 }, show: 12,
    goal: 'Plant at most 3 cells that flip back and forth forever: an oscillator with period 2.',
    hint: 'Three in a row.',
    check(sim) {
      const k0 = sim.key(); if (!sim.pop) return { ok: false, msg: 'Plant some cells first.' };
      const k1 = sim.to(1).key(), k2 = sim.to(2).key();
      if (k2 === k0 && k1 !== k0) return { ok: true, msg: 'It blinks: two phases, forever.' };
      if (k1 === k0) return { ok: false, msg: 'That one sits still. It needs to change and come back.' };
      return { ok: false, msg: sim.to(2).pop ? 'It changed, but didn\'t come back after 2 generations.' : 'It died out.' };
    },
  },
  {
    id: 'still7', title: 'Seven-cell still life', rule: LIFE, budget: 7, box: { x: 0, y: 0, w: 6, h: 6 }, show: 20,
    goal: 'Plant exactly 7 cells that never change: every live cell has 2 or 3 neighbours and no dead cell has exactly 3.',
    hint: 'Try bending a beehive.',
    check(sim) {
      if (sim.pop !== 7) return { ok: false, msg: `That's ${sim.pop} cells. Use exactly 7.` };
      const k0 = sim.key();
      return sim.to(1).key() === k0 ? { ok: true, msg: 'Perfectly still. A loaf, or an eater?' } : { ok: false, msg: 'It changed at generation 1.' };
    },
  },
  {
    id: 'sail', title: 'Set sail', rule: LIFE, budget: 5, box: { x: 0, y: 0, w: 5, h: 5 }, show: 200,
    goal: 'Plant at most 5 cells that travel out of the garden: something must be at least 25 cells beyond the bed by generation 200.',
    hint: 'Five cells is exactly a glider.',
    check(sim) {
      const n = sim.to(200).farFrom(this.box, 25);
      return n ? { ok: true, msg: 'Off it goes, a quarter of a cell per generation.' } : { ok: false, msg: 'Nothing has left the garden by generation 200.' };
    },
  },
  {
    id: 'diehard', title: 'Die hard', rule: LIFE, budget: 7, box: { x: 0, y: 0, w: 8, h: 8 }, show: 200,
    goal: 'Plant at most 7 cells that are still alive at generation 100 but have vanished completely by generation 200.',
    hint: 'One famous pattern lasts exactly 130 generations.',
    check(sim) {
      if (!sim.to(100).pop) return { ok: false, msg: `It died too soon, before generation 100.` };
      if (sim.to(200).pop) return { ok: false, msg: `Still ${sim.pop} cells alive at generation 200.` };
      return { ok: true, msg: 'Gone without a trace.' };
    },
  },
  {
    id: 'methuselah', title: 'Methuselah', rule: LIFE, budget: 6, box: { x: 0, y: 0, w: 6, h: 6 }, show: 1200,
    goal: 'Plant at most 6 cells that keep changing for at least 1000 generations before they settle down.',
    hint: 'The most famous one has 5 cells and looks like a lopsided R.',
    check(sim) {
      const t = lifespan(sim, 3000);
      return t >= 1000 ? { ok: true, msg: `It settled at generation ${t.toLocaleString('en')}.`, score: t } : { ok: false, msg: `It settled at generation ${t}. Needs 1,000.`, score: t };
    },
  },
  {
    id: 'ship', title: 'A bigger ship', rule: LIFE, budget: 12, box: { x: 0, y: 0, w: 8, h: 8 }, show: 80,
    goal: 'Plant at most 12 cells that move as one: after a few generations the same shape is back, somewhere else. It must have at least 6 cells, so a glider alone won\'t do.',
    hint: 'A lightweight spaceship has 9 cells and flies sideways.',
    check(sim) {
      if (sim.pop < 6) return { ok: false, msg: 'It needs at least 6 cells.' };
      const s0 = sim.shape();
      for (let p = 1; p <= 8; p++) {
        const s = sim.to(p).shape();
        if (s.key === s0.key) {
          if (s.x0 !== s0.x0 || s.y0 !== s0.y0) return { ok: true, msg: `It moves ${Math.max(Math.abs(s.x0 - s0.x0), Math.abs(s.y0 - s0.y0))} cells every ${p} generations.` };
          return { ok: false, msg: 'It repeats, but stays put: that\'s an oscillator.' };
        }
      }
      return { ok: false, msg: 'Its shape didn\'t come back within 8 generations.' };
    },
  },
  {
    id: 'period3', title: 'Waltz in three', rule: LIFE, budget: 48, box: { x: 0, y: 0, w: 17, h: 17 }, show: 30,
    goal: 'Plant at most 48 cells that repeat every 3 generations (and not every 1).',
    hint: 'The pulsar is the most beautiful one. Patterns has it.',
    check(sim) {
      if (!sim.pop) return { ok: false, msg: 'Plant some cells first.' };
      const k0 = sim.key(), k1 = sim.to(1).key(), k3 = sim.to(3).key();
      if (k3 === k0 && k1 !== k0) return { ok: true, msg: 'One, two, three, one, two, three...' };
      return { ok: false, msg: k1 === k0 ? 'It sits still.' : 'It doesn\'t come back after 3 generations.' };
    },
  },
  {
    id: 'block', title: 'Break the block', rule: LIFE, budget: 5, box: { x: 0, y: 0, w: 6, h: 6 },
    given: block(17, 18), show: 300,
    goal: 'The block below sits still forever. Plant at most 5 cells that wreck it: by generation 300, the garden must be completely empty.',
    hint: 'Send a glider. Most lanes leave debris behind; a few leave nothing at all.',
    check(sim) {
      sim.to(300);
      return sim.pop ? { ok: false, msg: `${sim.pop} cells of debris are left.` } : { ok: true, msg: 'A clean sweep: nothing left at all.' };
    },
  },
  {
    id: 'eater', title: 'Eat the glider', rule: LIFE, budget: 7, box: { x: 10, y: 10, w: 7, h: 7 },
    given: gliderSE(0, 0), show: 200,
    goal: 'A glider is flying at the bed. Plant at most 7 cells that swallow it and come out exactly as they were.',
    hint: 'The eater looks like a fishhook.',
    check(sim) {
      const mine = sim.cells(this.box);
      const before = new Set();
      for (let i = 0; i < mine.length; i += 3) before.add(mine[i] + ',' + mine[i + 1]);
      if (!before.size) return { ok: false, msg: 'Plant something in the bed.' };
      sim.to(200);
      const after = sim.cells();
      const same = after.length / 3 === before.size && after.every((v, i) => i % 3 || before.has(after[i] + ',' + after[i + 1]));
      return same ? { ok: true, msg: 'Swallowed whole, and the eater is good as new.' } : { ok: false, msg: 'Your cells didn\'t come out exactly as they were.' };
    },
  },
  {
    id: 'gun', title: 'Build a gun', rule: LIFE, budget: 40, box: { x: 0, y: 0, w: 38, h: 11 }, show: 1500,
    goal: 'Plant at most 40 cells that stay put and keep firing: by generation 1500, at least 100 cells must have flown more than 40 cells from the bed, while something still lives inside it.',
    hint: 'Bill Gosper found the first gun in 1970. Patterns has it.',
    check(sim) {
      sim.to(1500);
      const far = sim.farFrom(this.box, 40), home = sim.cells(this.box).length / 3;
      if (!home) return { ok: false, msg: 'Nothing is left in the bed.' };
      return far >= 100 ? { ok: true, msg: `${far} cells have flown away, and it's still firing.` } : { ok: false, msg: `Only ${far} cells got more than 40 away. Needs 100.` };
    },
  },
  {
    id: 'brain', title: 'Brainstorm', rule: 'B2/S/C3', budget: 4, box: { x: 0, y: 0, w: 4, h: 4 }, show: 200,
    goal: 'In Brian\'s Brain a cell fires once, rests for a turn, then is ready again. Plant at most 4 cells that grow a storm of at least 6,000 cells by generation 200.',
    hint: 'Two neighbouring cells already make about 5,000. Where does a third or fourth help?',
    check(sim) {
      sim.to(200);
      return sim.pop >= 6000 ? { ok: true, msg: `A storm of ${sim.pop.toLocaleString('en')} cells.` } : { ok: false, msg: `${sim.pop.toLocaleString('en')} cells at generation 200. Needs 6,000.` };
    },
  },
];

/** Runs a challenge on the planted cells (flat [x,y,state,...] inside the bed). */
function checkChallenge(def, planted) {
  const xy = [], st = [];
  if (def.given) for (let i = 0; i < def.given.length; i += 2) { xy.push(def.given[i], def.given[i + 1]); st.push(1); }
  let n = 0;
  for (let i = 0; i < planted.length; i += 3) {
    const x = planted[i], y = planted[i + 1];
    if (x < def.box.x || y < def.box.y || x >= def.box.x + def.box.w || y >= def.box.y + def.box.h) continue;
    xy.push(x, y); st.push(planted[i + 2] || 1); n++;
  }
  if (n > def.budget) return { ok: false, msg: `That's ${n} cells; the limit is ${def.budget}.` };
  if (!n) return { ok: false, msg: 'Plant something in the dashed bed first.' };
  if (def.daily) return scoreDaily(def, xy, st);
  return def.check(new Sim(def.rule, xy, st));
}

/* ---------- the daily puzzle ---------- */
const DAILY_KINDS = {
  lifespan: {
    title: 'Longest life', icon: '🌱', unit: 'generations',
    rules: ['B3/S23', 'B3/S23', 'B36/S23', 'B368/S245', 'B36/S125'],
    goal: (d) => `Plant at most ${d.budget} cells. Score: how many generations before the garden settles down (stops changing, or just repeats). Beat par.`,
  },
  bloom: {
    title: 'Biggest bloom', icon: '🌸', unit: 'cells at the peak',
    rules: ['B3/S23', 'B3/S23', 'B36/S23', 'B368/S245', 'B36/S125'],
    goal: (d) => `Plant at most ${d.budget} cells. Score: the largest population your garden reaches in ${d.gens} generations. Beat par.`,
  },
  reach: {
    title: 'Far flung', icon: '🌾', unit: 'cells beyond the hedge',
    rules: ['B3/S23', 'B3/S23', 'B36/S23'],
    goal: (d) => `Plant at most ${d.budget} cells. Score: how many live cells are more than ${d.hedge} cells beyond the bed at generation ${d.gens}. Beat par.`,
  },
};
const RULE_NAMES = { 'B3/S23': 'Life', 'B36/S23': 'HighLife', 'B368/S245': 'Morley', 'B36/S125': '2x2', 'B3678/S34678': 'Day & Night' };

function dailyDef(day) {
  const rng = mulberry32(seedOf('cellular-garden ' + day));
  const kinds = Object.keys(DAILY_KINDS);
  const kind = kinds[Math.floor(rng() * kinds.length)];
  const K = DAILY_KINDS[kind];
  const rule = K.rules[Math.floor(rng() * K.rules.length)];
  const budget = 5 + Math.floor(rng() * 4);
  const w = 5 + Math.floor(rng() * 4), h = 5 + Math.floor(rng() * 4);
  const d = {
    daily: true, day, id: 'daily-' + day, kind, rule, budget,
    box: { x: 0, y: 0, w, h },
    gens: kind === 'lifespan' ? 3000 : kind === 'bloom' ? 1000 : 800,
    hedge: 40,
    title: `${K.icon} ${K.title}`, unit: K.unit,
    ruleName: RULE_NAMES[rule] || rule,
  };
  d.goal = K.goal(d);
  d.show = kind === 'lifespan' ? 3000 : d.gens;
  return d;
}

function scoreDaily(d, xy, st) {
  const sim = new Sim(d.rule, xy, st);
  const trace = [sim.pop];
  let score;
  if (d.kind === 'lifespan') {
    score = lifespan(sim, d.gens, trace);
  } else if (d.kind === 'bloom') {
    score = sim.pop;
    while (sim.gen < d.gens) { sim.to(sim.gen + 1); if (sim.pop > score) score = sim.pop; if (sim.gen % 10 === 0) trace.push(sim.pop); if (!sim.pop) break; }
  } else {
    while (sim.gen < d.gens) { sim.to(sim.gen + 10); trace.push(sim.pop); if (!sim.pop) break; }
    score = sim.farFrom(d.box, d.hedge);
  }
  return { ok: true, score, trace: shrinkTrace(trace, 10) };
}
const shrinkTrace = (t, n) => Array.from({ length: n }, (_, i) => t[Math.min(t.length - 1, Math.round(i * (t.length - 1) / (n - 1)))] || 0);

/** Par: the best of a fixed set of random plantings from the day's own seed, so it is reachable and the same for everyone. */
function dailyPar(d, tries = 80) {
  const rng = mulberry32(seedOf('cellular-garden par ' + d.day));
  let best = 0;
  for (let t = 0; t < tries; t++) {
    const n = Math.max(3, d.budget - Math.floor(rng() * 3));
    const used = new Set(), xy = [], st = [];
    while (xy.length < n * 2) {
      const x = Math.floor(rng() * d.box.w), y = Math.floor(rng() * d.box.h);
      if (used.has(x + ',' + y)) continue;
      used.add(x + ',' + y); xy.push(d.box.x + x, d.box.y + y); st.push(1);
    }
    best = Math.max(best, scoreDaily(d, xy, st).score);
  }
  // "Far flung" often has no random planting reach the hedge; one glider (5 cells) always does in Life and HighLife.
  return Math.max(d.kind === 'reach' ? 5 : 1, best);
}
const dailyStars = (score, par) => (score >= par * 4 ? 3 : score >= par * 2 ? 2 : score >= par ? 1 : 0);

const api = { CHALLENGES, checkChallenge, dailyDef, dailyPar, dailyStars, dayKey, seedOf, mulberry32, lifespan, Sim, RULE_NAMES };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else Object.assign(root, { CGChallenges: api });
})(typeof self !== 'undefined' ? self : this);
