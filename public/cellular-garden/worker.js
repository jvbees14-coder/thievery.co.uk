/* Cellular Garden — the worker. The page starts two of these:
     - the garden (?role=view): holds the live pattern, steps it, and draws
       the visible part into a small byte buffer the page colours in;
     - the checker (?role=check): marks challenges and works out the daily par,
       so a long check never stutters the garden.
   Both run life.js, so the page, the checker and the tests share one set of rules. */
importScripts('life.js', 'challenges.js');
const { parseRule, makeEngine, HashLife } = self.CGLife;
const CH = self.CGChallenges;
const role = new URLSearchParams(location.search).get('role') || 'view';

/* ================= Checker ================= */
if (role === 'check') {
  const parCache = new Map();
  self.onmessage = (e) => {
    const m = e.data;
    try {
      if (m.type === 'check') {
        const def = m.day ? CH.dailyDef(m.day) : CH.CHALLENGES.find(c => c.id === m.id);
        const t0 = performance.now();
        const r = CH.checkChallenge(def, m.cells);
        self.postMessage({ type: 'checked', req: m.req, result: r, ms: performance.now() - t0 });
      } else if (m.type === 'par') {
        if (!parCache.has(m.day)) parCache.set(m.day, CH.dailyPar(CH.dailyDef(m.day)));
        self.postMessage({ type: 'par', req: m.req, day: m.day, par: parCache.get(m.day) });
      }
    } catch (err) {
      self.postMessage({ type: 'error', req: m.req, message: String(err && err.message || err) });
    }
  };
} else {

/* ================= Garden ================= */
let rule = parseRule('B3/S23');
let eng = makeEngine(rule);
let owed = 0;
let startSnap = 0;
const undo = [];
const UNDO_MAX = 60;

function reply(msg, transfer) { self.postMessage(msg, transfer || []); }

function addCells(cells) {
  if (eng instanceof HashLife) {
    const xy = [];
    for (let i = 0; i < cells.length; i += 3) xy.push(cells[i], cells[i + 1]);
    eng.addCells(xy);
  } else {
    for (let i = 0; i < cells.length; i += 3) eng.set(cells[i], cells[i + 1], Math.min(cells[i + 2] || 1, rule.states - 1));
  }
}
function dropSnaps() {
  for (const id of undo) eng.drop(id);
  undo.length = 0;
  if (startSnap) eng.drop(startSnap);
  startSnap = 0;
}
function setRule(text) {
  const r = parseRule(text);
  if (r.text === rule.text) return r;
  const cells = eng.cells();
  const gen = eng.gen;
  dropSnaps();
  if ((r.states > 2) === (rule.states > 2)) { eng.setRule(r); rule = r; return r; }
  rule = r;
  eng = makeEngine(r);
  addCells(cells);
  eng.gen = gen;
  return r;
}

/** Hyper speed: HashLife leaps 2^J generations per step. Up to 60/s it is one generation a step. */
function stepSizeFor(speed) {
  if (!(eng instanceof HashLife) || speed <= 60) return 0;
  return Math.min(40, Math.floor(Math.log2(speed / 60)));
}

function advance(m) {
  let stopped = false, err = null;
  if (!m.running || !(m.speed > 0)) { owed = 0; return { stopped, err }; }
  let J = stepSizeFor(m.speed);
  eng.setStep(J);
  let chunk = 2 ** J;
  owed = Math.min(owed + m.speed * Math.min(m.dt, 0.1), chunk * 4 + m.speed * 0.05);
  const t0 = performance.now();
  while (owed >= chunk) {
    if (eng.gen + chunk > m.stopAt) {
      // Land exactly on the generation asked for.
      while (J > 0 && eng.gen + 2 ** J > m.stopAt) J--;
      if (eng.gen + 2 ** J > m.stopAt) { stopped = true; owed = 0; break; }
      eng.setStep(J); chunk = 2 ** J;
    }
    try { eng.step(); } catch (e) {
      if (eng instanceof HashLife) { eng.gc(); }
      err = 'This pattern is too wild for that speed on this device. Try a slower speed.';
      owed = 0; break;
    }
    owed -= chunk;
    if (eng.gen >= m.stopAt) { stopped = true; owed = 0; break; }
    if (performance.now() - t0 > 28) { owed = 0; break; }
  }
  return { stopped, err };
}

self.onmessage = (e) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'rule': {
        const r = setRule(m.rule);
        reply({ type: 'rule', req: m.req, ok: true, text: r.text, states: r.states });
        break;
      }
      case 'edit':   // [x, y, state, ...]: set exactly, 0 erases
        for (let i = 0; i < m.cells.length; i += 3) eng.set(m.cells[i], m.cells[i + 1], m.cells[i + 2]);
        break;
      case 'add':    // stamp cells on top of what's there
        addCells(m.cells);
        break;
      case 'load':   // replace everything, generation 0
        if (m.rule) setRule(m.rule);
        dropSnaps();
        eng.clear(); owed = 0;
        addCells(m.cells);
        reply({ type: 'loaded', req: m.req, text: rule.text, states: rule.states, pop: eng.population });
        break;
      case 'clear':
        eng.clear(); owed = 0;
        if (startSnap) { eng.drop(startSnap); startSnap = 0; }
        break;
      case 'pushUndo':
        undo.push(eng.snapshot());
        while (undo.length > UNDO_MAX) eng.drop(undo.shift());
        break;
      case 'undo': {
        const id = undo.pop();
        if (id) { eng.restore(id); eng.drop(id); }
        reply({ type: 'undone', req: m.req, ok: !!id, gen: eng.gen });
        break;
      }
      case 'saveStart':
        if (startSnap) eng.drop(startSnap);
        startSnap = eng.snapshot();
        break;
      case 'reset': {
        const ok = !!startSnap && eng.restore(startSnap);
        owed = 0;
        reply({ type: 'reset', req: m.req, ok, gen: eng.gen });
        break;
      }
      case 'stepOnce': {
        eng.setStep(0);
        const t0 = performance.now();
        for (let i = 0; i < (m.n || 1); i++) { eng.step(); if (performance.now() - t0 > 500) break; }
        break;
      }
      case 'frame': {
        const t0 = performance.now();
        const { stopped, err } = advance(m);
        const t1 = performance.now();
        const r = eng.render(m.view);
        reply({
          type: 'frame', req: m.req, gen: eng.gen, pop: eng.population, stopped, err,
          buf: r.buf, bw: r.bw, bh: r.bh, bx0: r.bx0, by0: r.by0, block: r.block,
          stepMs: t1 - t0, drawMs: performance.now() - t1, nodes: eng.count || 0,
        }, [r.buf.buffer]);
        break;
      }
      case 'cells':
        reply({ type: 'cells', req: m.req, cells: eng.cells(m.limit || 4e6, m.rect || null), text: rule.text, states: rule.states, gen: eng.gen });
        break;
      case 'bbox':
        reply({ type: 'bbox', req: m.req, bbox: eng.bbox() });
        break;
    }
  } catch (err) {
    reply({ type: 'error', req: m.req, message: String(err && err.message || err) });
  }
};
}
