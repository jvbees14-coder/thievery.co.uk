/* Ripple Tank — the page: tools, scenes, sound, the daily puzzle, the tour.
   The physics is in sim.js and the puzzle generator in daily.js. */
'use strict';
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const TAU = Math.PI * 2;

/* ================= Set-up ================= */
const glCanvas = $('gl'), ov = $('overlay'), octx = ov.getContext('2d');
let sim;
try { sim = new RippleSim(glCanvas); }
catch (e) {
  const d = document.createElement('div');
  d.className = 'fatal';
  d.innerHTML = '<div><h2>The tank can’t fill here</h2><p></p></div>';
  d.querySelector('p').textContent = (e && e.message ? e.message : String(e)) + ' Try a current version of Chrome, Edge, Firefox or Safari.';
  document.body.appendChild(d);
  throw e;
}

// Calibration of the drives, so a source at amplitude 1 gives similar waves at any frequency.
const K_POINT = 0.15, K_LINE = 0.0084;
const AMP_REF = 0.3;                 // typical wave height a few cm from a source
const MAX_SPEED_C = 1.6;

let nextId = 1;
const scene = { sources: [], walls: [], barriers: [], shallows: [], ear: null };
let selected = null;                 // an object from scene, or the ear
let tool = 'move';
let running = true, slow = false;
let puzzle = null;
let warm = 0;                        // steps still to run fast while a puzzle fills
let prefs = { view: 0 };
try { prefs = Object.assign(prefs, JSON.parse(localStorage.getItem('rt-prefs') || '{}')); } catch (e) {}
const savePrefs = () => { try { localStorage.setItem('rt-prefs', JSON.stringify(prefs)); } catch (e) {} };

/* ================= Geometry: tank cells ↔ screen ================= */
let W = 0, H = 0, DPR = 1;
const view = { s: 1, ox: 0, oy: 0, portrait: false };
// On thievery.co.uk the site adds a bar along the top (and, on a phone, a tab
// bar along the bottom). The tank, the canvases and every control live between
// them; --rt-top and --rt-bottom are 0px when the page stands alone.
let chromeTop = 0, chromeBottom = 0;
function measureChrome() {
  const bar = document.querySelector('.site-bar');
  chromeTop = bar ? Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) : 0;
  const tabs = bar && bar.querySelector('.menu-nav');
  chromeBottom = tabs && getComputedStyle(tabs).position === 'fixed' ? Math.max(0, Math.round(window.innerHeight - tabs.getBoundingClientRect().top)) : 0;
  document.documentElement.style.setProperty('--rt-top', chromeTop + 'px');
  document.documentElement.style.setProperty('--rt-bottom', chromeBottom + 'px');
}
function layout() {
  measureChrome();
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  // W × H is the canvas, in its own coordinates (0, 0 at its top-left).
  W = window.innerWidth; H = Math.max(1, window.innerHeight - chromeTop - chromeBottom);
  for (const c of [glCanvas, ov]) { c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); }
  let top = $('top').getBoundingClientRect().bottom - chromeTop;
  // On narrow screens the puzzle banner would hide part of the tank, so the tank sits below it.
  const ban = $('banner');
  if (!ban.hidden && W <= 720) top = Math.max(top, ban.getBoundingClientRect().bottom - chromeTop + 4);
  const dock = $('dock').getBoundingClientRect();
  const dockTop = dock.top - chromeTop;
  document.documentElement.style.setProperty('--rt-dock-h', (dock.height + 4) + 'px');
  const pad = 8;
  const ax = pad, ay = top + 2, aw = W - 2 * pad, ah = dockTop - top - 8;
  view.portrait = ah > aw * 1.1;
  const tw = view.portrait ? RT_NY : RT_NX, th = view.portrait ? RT_NX : RT_NY;
  view.s = Math.max(0.1, Math.min(aw / tw, ah / th));
  view.ox = ax + (aw - tw * view.s) / 2;
  view.oy = ay + (ah - th * view.s) / 2;
  octx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
/** Pointer position in canvas coordinates. */
const local = (e) => { const r = ov.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
function toScreen(gx, gy) {
  return view.portrait
    ? { x: view.ox + (RT_NY - gy) * view.s, y: view.oy + gx * view.s }
    : { x: view.ox + gx * view.s, y: view.oy + gy * view.s };
}
function toGrid(sx, sy) {
  return view.portrait
    ? { x: (sy - view.oy) / view.s, y: RT_NY - (sx - view.ox) / view.s }
    : { x: (sx - view.ox) / view.s, y: (sy - view.oy) / view.s };
}
function blitMatrix() {
  const { s, ox, oy } = view;
  if (!view.portrait) {
    return new Float32Array([2 * RT_NX * s / W, 0, 0, 0, -2 * RT_NY * s / H, 0, 2 * ox / W - 1, 1 - 2 * oy / H, 1]);
  }
  return new Float32Array([0, -2 * RT_NX * s / H, 0, -2 * RT_NY * s / W, 0, 0, 2 * (ox + RT_NY * s) / W - 1, 1 - 2 * oy / H, 1]);
}
const inTank = (g) => g.x >= 0 && g.y >= 0 && g.x <= RT_NX && g.y <= RT_NY;
const cm = (cells) => (cells * RT_CELL_MM / 10);

/* ================= Walls, slits and shallows → the grid ================= */
const WALL_HALF = 1.6, BARRIER_W = 4;
function segDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
  const t = L ? clamp(((px - x1) * dx + (py - y1) * dy) / L, 0, 1) : 0;
  return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
}
function slitGaps(b) {
  return b.slits === 2 ? [b.yc - b.sep / 2, b.yc + b.sep / 2] : [b.yc];
}
let staticDirty = false, staticTimer = 0;
function rebuildStatic() {
  const S = RT_SPONGE, TX = RT_TX;
  sim.wall.fill(0); sim.speed2.fill(1);
  for (const w of scene.walls) {
    const x0 = Math.floor(Math.min(w.x1, w.x2) - 3), x1 = Math.ceil(Math.max(w.x1, w.x2) + 3);
    const y0 = Math.floor(Math.min(w.y1, w.y2) - 3), y1 = Math.ceil(Math.max(w.y1, w.y2) + 3);
    for (let y = Math.max(-S, y0); y <= Math.min(RT_NY + S - 1, y1); y++)
      for (let x = Math.max(-S, x0); x <= Math.min(RT_NX + S - 1, x1); x++)
        if (segDist(x + 0.5, y + 0.5, w.x1, w.y1, w.x2, w.y2) <= WALL_HALF) sim.wall[(y + S) * TX + x + S] = 1;
  }
  for (const b of scene.barriers) {
    const gaps = slitGaps(b);
    const xa = Math.round(b.x - BARRIER_W / 2);
    for (let j = 0; j < RT_TY; j++) {
      const gy = j - S + 0.5;
      if (gaps.some(g => Math.abs(gy - g) < b.width / 2)) continue;
      for (let x = xa; x < xa + BARRIER_W; x++) {
        const i = x + S;
        if (i >= 0 && i < TX) sim.wall[j * TX + i] = 1;
      }
    }
  }
  for (const h of scene.shallows) {
    const x0 = Math.floor(h.x - h.rx - 4), x1 = Math.ceil(h.x + h.rx + 4);
    const y0 = Math.floor(h.y - h.ry - 4), y1 = Math.ceil(h.y + h.ry + 4);
    for (let y = Math.max(-S, y0); y <= Math.min(RT_NY + S - 1, y1); y++)
      for (let x = Math.max(-S, x0); x <= Math.min(RT_NX + S - 1, x1); x++) {
        // Signed distance (approx.) to the ellipse edge, in cells; the depth eases over 4 cells.
        const nx = (x + 0.5 - h.x) / h.rx, ny = (y + 0.5 - h.y) / h.ry;
        const rr = Math.hypot(nx, ny);
        const dist = (rr - 1) * Math.min(h.rx, h.ry);
        const t = clamp(0.5 - dist / 4, 0, 1);
        const k = (y + S) * TX + x + S;
        const v = 1 + (h.depth - 1) * t * t * (3 - 2 * t);
        sim.speed2[k] = Math.min(sim.speed2[k], v);
      }
  }
  sim.uploadStatic();
  staticDirty = false;
}
function markStatic(now) {
  // While dragging, re-send the grid at most ~12 times a second.
  if (now) { rebuildStatic(); return; }
  staticDirty = true;
  if (!staticTimer) staticTimer = setTimeout(() => { staticTimer = 0; if (staticDirty) rebuildStatic(); }, 80);
}

/* ================= Scene objects ================= */
function addSource(o) {
  const s = Object.assign({ id: nextId++, kind: 'point', x: 240, y: 160, f: 10, phase: 0, amp: 1, speed: 0, dir: 0, born: sim.time }, o);
  scene.sources.push(s);
  return s;
}
function addWall(o) { const w = Object.assign({ id: nextId++, type: 'wall' }, o); scene.walls.push(w); return w; }
function addBarrier(o) { const b = Object.assign({ id: nextId++, type: 'barrier', slits: 2, width: 10, sep: 60 }, o); scene.barriers.push(b); return b; }
function addShallow(o) { const h = Object.assign({ id: nextId++, type: 'shallow', depth: 0.35 }, o); scene.shallows.push(h); return h; }
const typeOf = (o) => (o === scene.ear ? 'ear' : scene.sources.includes(o) ? 'source' : o.type);
function removeObject(o) {
  if (o === scene.ear) { scene.ear = null; updateEarCard(); }
  for (const k of ['sources', 'walls', 'barriers', 'shallows']) {
    const i = scene[k].indexOf(o);
    if (i >= 0) { scene[k].splice(i, 1); if (k !== 'sources') markStatic(true); }
  }
  if (selected === o) select(null);
}
function clearScene() {
  scene.sources = []; scene.walls = []; scene.barriers = []; scene.shallows = [];
  select(null);
  rebuildStatic();
}

/* ================= Forcing each step ================= */
const forcing = [];
function stepSources() {
  forcing.length = 0;
  const t = sim.time;
  for (const s of scene.sources) {
    if (s.amp <= 0) continue;
    const ramp = Math.min(1, (t - s.born) / 0.12);
    const w = TAU * s.f;
    const drive = s.kind === 'line' ? K_LINE * (s.f / 10) : K_POINT * Math.sqrt(s.f / 10);
    const v = s.amp * drive * ramp * Math.sin(w * t + s.phase * Math.PI / 180);
    forcing.push({ x: s.x, y: s.y, v, kind: s.kind === 'line' ? 1 : 0 });
    if (s.kind === 'moving' && s.speed > 0) {
      const step = s.speed * RT_COURANT;   // cells per step: wave speed is 0.5 cells/step
      s.x += Math.cos(s.dir) * step; s.y += Math.sin(s.dir) * step;
      const m = 6;
      if (s.x < m || s.x > RT_NX - m) { s.dir = Math.PI - s.dir; s.x = clamp(s.x, m, RT_NX - m); }
      if (s.y < m || s.y > RT_NY - m) { s.dir = -s.dir; s.y = clamp(s.y, m, RT_NY - m); }
    }
  }
  return forcing;
}

/* ================= Sound: the ear ================= */
const ear = { prev: 0, have: false, t: 0, lastCross: null, f: 0, env: 0, hist: new Float32Array(900), hi: 0, peak: 0.05 };
let audio = null, soundOn = false;
function ensureAudio() {
  if (audio) return audio;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  const ctx = new AC();
  const osc = ctx.createOscillator();
  // A soft, slightly hollow tone: a few odd and even harmonics.
  const real = new Float32Array([0, 0, 0, 0, 0, 0]);
  const imag = new Float32Array([0, 1, 0.32, 0.14, 0.05, 0.02]);
  osc.setPeriodicWave(ctx.createPeriodicWave(real, imag));
  osc.frequency.value = 320;
  const g = ctx.createGain(); g.gain.value = 0;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
  const master = ctx.createGain(); master.gain.value = 0.9;
  osc.connect(g); g.connect(lp); lp.connect(master); master.connect(ctx.destination);
  osc.start();
  audio = { ctx, osc, g };
  return audio;
}
function feedEar(samples) {
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    ear.t++;
    if (ear.have) {
      if (ear.prev < 0 && s >= 0) {
        const tc = ear.t - 1 + (-ear.prev) / (s - ear.prev);
        if (ear.lastCross !== null) {
          const fi = 1 / ((tc - ear.lastCross) * RT_DT);
          if (fi > 1.5 && fi < 80 && ear.env > 0.02 * ear.peak) ear.f = ear.f ? ear.f + (fi - ear.f) * 0.4 : fi;
        }
        ear.lastCross = tc;
      }
      // Envelope from the height and its rate of change: smooth for a steady tone, follows beats.
      const w = TAU * Math.max(ear.f || 10, 2);
      const mid = (s + ear.prev) / 2, du = (s - ear.prev) / RT_DT;
      const a = Math.sqrt(mid * mid + (du / w) * (du / w));
      ear.env += (a - ear.env) * 0.06;
    }
    ear.prev = s; ear.have = true;
    ear.hist[ear.hi] = s; ear.hi = (ear.hi + 1) % ear.hist.length;
  }
  ear.peak = Math.max(ear.peak * 0.9995, ear.env, 0.02);
  if (audio && soundOn) {
    const now = audio.ctx.currentTime;
    const pitch = clamp((ear.f || 10) * 32, 60, 2000);
    audio.osc.frequency.setTargetAtTime(pitch, now, 0.03);
    const loud = 0.32 * (1 - Math.exp(-ear.env / AMP_REF));
    audio.g.gain.setTargetAtTime(running ? loud : 0, now, 0.015);
  }
}
function resetEar() { ear.have = false; ear.lastCross = null; ear.f = 0; ear.env = 0; ear.hist.fill(0); ear.peak = 0.05; }
function setSound(on) {
  soundOn = on;
  if (on) {
    const a = ensureAudio();
    if (!a) { toast('This browser has no Web Audio.'); soundOn = false; }
    else a.ctx.resume();
    if (!scene.ear) { scene.ear = { x: Math.round(RT_NX * 0.7), y: Math.round(RT_NY * 0.5) }; resetEar(); toast('Drag the ear to listen anywhere in the tank.'); }
  } else if (audio) audio.g.gain.setTargetAtTime(0, audio.ctx.currentTime, 0.02);
  $('soundBtn').setAttribute('aria-pressed', soundOn);
  updateEarCard();
}
function updateEarCard() {
  $('earCard').hidden = !scene.ear;
  $('earSoundBtn').textContent = soundOn ? 'Sound on' : 'Sound off';
  $('earSoundBtn').setAttribute('aria-pressed', soundOn);
}
const scope = $('earScope'), sctx = scope.getContext('2d');
function drawScope() {
  if (!scene.ear) return;
  const w = scope.width, h = scope.height, n = ear.hist.length;
  sctx.clearRect(0, 0, w, h);
  sctx.strokeStyle = 'rgba(140,205,235,0.18)'; sctx.lineWidth = 1;
  sctx.beginPath(); sctx.moveTo(0, h / 2); sctx.lineTo(w, h / 2); sctx.stroke();
  const sc = (h * 0.45) / Math.max(ear.peak * 1.1, 0.02);
  sctx.strokeStyle = '#5fe0d0'; sctx.lineWidth = 2;
  sctx.beginPath();
  for (let i = 0; i < n; i++) {
    const v = ear.hist[(ear.hi + i) % n];
    const x = i / (n - 1) * w, y = h / 2 - clamp(v * sc, -h / 2, h / 2);
    i ? sctx.lineTo(x, y) : sctx.moveTo(x, y);
  }
  sctx.stroke();
  const loud = Math.round(100 * (1 - Math.exp(-ear.env / AMP_REF)));
  $('earInfo').textContent = ear.env < 0.004 ? 'still water' : `${(ear.f || 0).toFixed(1)} Hz · ${loud}%`;
}

/* ================= Puzzle ================= */
function puzzleProbes() {
  const p = puzzle.def;
  if (p.kind === 'quiet') return [[p.mark.x, p.mark.y]];
  if (p.kind === 'harbour') return [[p.boat.x, p.boat.y]];
  const pts = [[p.lit.x, p.lit.y], [p.dark.x, p.dark.y]];
  for (let y = 16; y <= RT_NY - 16; y += 7) pts.push([p.screenX, y]);
  return pts;
}
function startPuzzle(day) {
  const def = rtPuzzle(day);
  if (!def.title) { toast('That puzzle could not be dealt.'); return; }
  closePanels();
  puzzle = { def, day, late: day !== rtDayKey(), moves: 0, state: 'warming', base: null, hold: null, lastMove: 0, solvedMoves: 0 };
  scene.ear = null; updateEarCard();
  clearScene();
  for (const s of def.sources || []) addSource(Object.assign({}, s, { born: -1 }));
  for (const b of def.barriers || []) addBarrier(Object.assign({}, b));
  rebuildStatic();
  sim.clear(); sim.time = 0;
  warm = 1400;
  setTool('move');
  $('banner').hidden = false; $('banner').classList.remove('collapsed'); $('pzHide').textContent = 'Hide text';
  $('pzTitle').textContent = def.title;
  $('pzDay').textContent = (puzzle.late ? 'from ' : '') + dayLabel(day);
  $('pzGoal').textContent = def.goal + (def.f ? ` The waves are ${(RT_C / def.f / 10).toFixed(1)} cm long.` : '');
  $('pzShare').hidden = true;
  $('pzResult').textContent = 'Filling the tank…'; $('pzResult').className = 'result';
  updateBanner();
  updateToolAvailability();
  layout();
  history.replaceState(null, '', location.pathname + '?daily' + (puzzle.late ? '=' + day : ''));
}
function leavePuzzle() {
  puzzle = null; warm = 0;
  $('banner').hidden = true;
  updateToolAvailability();
  layout();
  history.replaceState(null, '', location.pathname);
  loadScene('two');
}
function updateBanner() {
  if (!puzzle) return;
  $('pzMoves').textContent = `${puzzle.moves} / ${puzzle.def.limit}`;
}
function canAct() {
  if (!puzzle) return true;
  if (puzzle.state === 'warming' || puzzle.state === 'measuring') { toast('One moment: the tank is still filling.'); return false; }
  if (puzzle.state === 'won') return true;
  if (puzzle.moves >= puzzle.def.limit) { toast('No moves left. Start over to try again.'); return false; }
  return true;
}
function spendMove() {
  if (!puzzle || puzzle.state === 'won') return;
  puzzle.moves++;
  puzzle.lastMove = sim.time;
  puzzle.hold = null;
  updateBanner();
}
const isLocked = (o) => !!(o && o.locked);
function puzzleAllowsAdd(kind) {
  if (!puzzle) return true;
  const added = scene.sources.filter(s => !s.locked).length + scene.walls.filter(w => !w.locked).length;
  if (added >= puzzle.def.maxAdded) { toast(puzzle.def.maxAdded ? `This puzzle allows ${puzzle.def.maxAdded} of those.` : 'Nothing can be added in this puzzle.'); return false; }
  return true;
}
function wallAllowed(x1, y1, x2, y2) {
  if (!puzzle || puzzle.def.kind !== 'harbour') return true;
  const p = puzzle.def;
  if (segDist(p.boat.x, p.boat.y, x1, y1, x2, y2) < p.boat.r + WALL_HALF) return 'Keep breakwaters out of the boat’s circle.';
  const s = p.sources[0];
  if (segDist(s.x, s.y, x1, y1, x2, y2) < 40) return 'Breakwaters can’t be built that close to the storm.';
  return true;
}
let probePending = false;
function handleProbes(res) {
  probePending = false;
  if (!puzzle) return;
  const p = puzzle.def;
  if (puzzle.state === 'measuring') {
    puzzle.base = res.map(r => Math.max(r.I, 1e-9));
    puzzle.state = 'playing';
    $('pzResult').textContent = '';
    return;
  }
  if (puzzle.state !== 'playing' && puzzle.state !== 'won') return;
  let ok, fill, label, mark;
  if (p.kind === 'quiet' || p.kind === 'harbour') {
    const ratio = res[0].I / puzzle.base[0];
    ok = ratio < p.threshold;
    fill = clamp(ratio, 0, 1); mark = p.threshold;
    label = `${p.kind === 'quiet' ? 'Waves at the mark' : 'Swell at the boat'}: <b>${Math.round(ratio * 100)}%</b> of the start (needs under ${Math.round(p.threshold * 100)}%)`;
  } else {
    const IL = res[0].I, ID = res[1].I;
    const peak = Math.max(...res.map(r => r.I), 1e-9);
    const lit = IL / peak, dark = ID / Math.max(IL, 1e-9);
    ok = lit >= 0.4 && dark <= 0.15;
    fill = clamp(lit, 0, 1); mark = 0.4;
    label = `Green <b>${Math.round(lit * 100)}%</b> of brightest (needs 40%) · Red <b>${Math.round(dark * 100)}%</b> of green (needs under 15%)`;
  }
  $('pzMeterLabel').innerHTML = label;
  const bar = $('pzMeter').querySelector('i');
  bar.style.width = `${Math.round(fill * 100)}%`;
  bar.classList.toggle('ok', ok);
  $('pzMeter').querySelector('s').style.left = `${mark * 100}%`;
  if (puzzle.state !== 'playing') return;
  if (ok && puzzle.moves > 0) {
    if (puzzle.hold === null) puzzle.hold = sim.time;
    const holdFor = sim.time - puzzle.hold;
    $('pzResult').textContent = holdFor > 0.3 ? 'Holding…' : '';
    $('pzResult').className = 'result';
    if (holdFor >= 1.5 && sim.time - puzzle.lastMove >= 0.8) winPuzzle();
  } else {
    puzzle.hold = null;
    const out = puzzle.moves >= p.limit && sim.time - puzzle.lastMove > 4;
    $('pzResult').textContent = out ? 'Out of moves. Start over to try a different idea.' : '';
    $('pzResult').className = 'result' + (out ? ' lose' : '');
  }
}
function winPuzzle() {
  puzzle.state = 'won';
  puzzle.solvedMoves = puzzle.moves;
  rtRememberSolve(puzzle.day, puzzle.moves, puzzle.late);
  const st = rtStats();
  const m = puzzle.moves;
  $('pzResult').textContent = `Solved in ${m} move${m === 1 ? '' : 's'}!` + (!puzzle.late && st.streak > 1 ? ` ${st.streak}-day streak.` : '');
  $('pzResult').className = 'result win';
  $('pzShare').hidden = false;
  layout();
  celebrate = { t0: performance.now() };
  setSelected(null);
}
let celebrate = null;
function dayLabel(key) {
  const d = new Date(key + 'T12:00:00Z');
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
async function shareResult() {
  if (!puzzle || puzzle.state !== 'won') return;
  const p = puzzle.def, m = puzzle.solvedMoves;
  const { streak } = rtStats();
  const link = location.origin + location.pathname + '?daily' + (puzzle.late ? '=' + puzzle.day : '');
  const lines = [
    `Ripple Tank · ${dayLabel(puzzle.day)}`,
    `${p.title}: solved in ${m} of ${p.limit} move${p.limit === 1 ? '' : 's'}`,
    '\u{1F30A}'.repeat(m) + '⚪'.repeat(Math.max(0, p.limit - m)),
  ];
  if (!puzzle.late && streak > 1) lines.push(`${streak}-day streak`);
  lines.push(link);
  const text = lines.join('\n');
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ text }); return; }
    await navigator.clipboard.writeText(text);
    toast('Copied. Paste it anywhere; it gives nothing away.');
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    window.prompt('Copy this:', text);
  }
}

/* ================= Scenes ================= */
const SCENES = [
  { id: 'ripples', name: 'Ripples', blurb: 'One source, waves spreading in circles.' },
  { id: 'two', name: 'Two sources', blurb: 'Interference: calm lines fan out between bright ones.' },
  { id: 'double', name: 'Double slit', blurb: 'Young’s experiment, in water.' },
  { id: 'single', name: 'Single slit', blurb: 'A gap about a wavelength wide spreads waves out.' },
  { id: 'harbour', name: 'Harbour wall', blurb: 'A dog-leg entrance keeps the swell outside.' },
  { id: 'doppler', name: 'Doppler', blurb: 'A moving source squeezes the waves ahead of it.' },
  { id: 'mach', name: 'Faster than the waves', blurb: 'A V-shaped shock, like a boat’s wake or a sonic boom.' },
  { id: 'beats', name: 'Beats', blurb: '10 Hz and 11 Hz: listen to them throb once a second.' },
  { id: 'mirror', name: 'Curved mirror', blurb: 'A parabolic wall gathers plane waves to a focus.' },
  { id: 'lens', name: 'Shallow lens', blurb: 'Slower water bends waves to a focus, like glass bends light.' },
];
function loadScene(id) {
  closePanels();
  if (puzzle) { puzzle = null; warm = 0; $('banner').hidden = true; updateToolAvailability(); layout(); history.replaceState(null, '', location.pathname); }
  clearScene();
  scene.ear = null;
  const b = -1;  // start in phase with the clock
  switch (id) {
    case 'ripples': addSource({ x: 240, y: 160, f: 10, born: b }); break;
    case 'two': addSource({ x: 150, y: 128, f: 10, born: b }); addSource({ x: 150, y: 192, f: 10, born: b }); break;
    case 'double':
      addSource({ kind: 'line', x: 26, y: 160, f: 10, born: b });
      addBarrier({ x: 150, yc: 160, slits: 2, width: 10, sep: 60 });
      break;
    case 'single':
      addSource({ kind: 'line', x: 26, y: 160, f: 10, born: b });
      addBarrier({ x: 150, yc: 160, slits: 1, width: 40, sep: 60 });
      break;
    case 'harbour':
      addSource({ kind: 'line', x: 26, y: 160, f: 7, born: b });
      addWall({ x1: 290, y1: -10, x2: 290, y2: 190 });
      addWall({ x1: 340, y1: 140, x2: 340, y2: 330 });
      addWall({ x1: 290, y1: 190, x2: 316, y2: 190 });
      break;
    case 'doppler': addSource({ kind: 'moving', x: 70, y: 160, f: 10, speed: 0.5, dir: 0, born: b }); break;
    case 'mach': addSource({ kind: 'moving', x: 50, y: 160, f: 10, speed: 1.4, dir: 0, born: b }); break;
    case 'beats':
      addSource({ x: 170, y: 125, f: 10, born: b }); addSource({ x: 170, y: 195, f: 11, born: b });
      scene.ear = { x: 330, y: 160 }; resetEar();
      break;
    case 'mirror': {
      addSource({ kind: 'line', x: 26, y: 160, f: 12, born: b });
      const fx = 330, vx = 430, F = vx - fx;      // focus and vertex of x = vx − (y−160)²/(4F)
      let prev = null;
      for (let y = 30; y <= 290; y += 20) {
        const p = { x: vx - (y - 160) * (y - 160) / (4 * F), y };
        if (prev) addWall({ x1: prev.x, y1: prev.y, x2: p.x, y2: p.y, group: 'mirror' });
        prev = p;
      }
      break;
    }
    case 'lens':
      addSource({ kind: 'line', x: 26, y: 160, f: 10, born: b });
      addShallow({ x: 170, y: 160, rx: 34, ry: 115, depth: 0.35 });
      break;
  }
  rebuildStatic();
  sim.clear(); sim.time = 0;
  updateEarCard();
  if (id === 'double' || id === 'single') toast('Try the Intensity view to see the fringes as steady stripes.');
  if (id === 'beats') toast(soundOn ? 'Listen: the tone swells and fades once a second.' : 'Turn on Sound to hear the beats.');
}
$('scenesList').innerHTML = SCENES.map(s => `<button class="scene" data-scene="${s.id}"><b>${s.name}</b><span>${s.blurb}</span></button>`).join('');
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-scene]');
  if (b) loadScene(b.dataset.scene);
});

/* ================= Tools ================= */
const TOOL_KEYS = { m: 'move', s: 'source', p: 'line', d: 'moving', w: 'wall', l: 'slits', h: 'shallow', e: 'ear', x: 'erase' };
function setTool(t) {
  tool = t;
  document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t));
  ov.classList.toggle('grab', t === 'move');
}
function updateToolAvailability() {
  const allowed = puzzle ? new Set(puzzle.def.tools.concat(['ear'])) : null;
  document.querySelectorAll('[data-tool]').forEach(b => { b.disabled = !!allowed && !allowed.has(b.dataset.tool); });
  if (allowed && !allowed.has(tool)) setTool('move');
  $('clearBtn').disabled = !!puzzle;
}
document.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => {
  setTool(b.dataset.tool);
  if (b.dataset.tool === 'ear' && !scene.ear) { setSound(true); }
}));

/* ================= Inspector ================= */
function setSelected(o) { select(o); }
function select(o) {
  selected = o;
  const ins = $('inspector');
  if (!o) { ins.hidden = true; $('stLambda').textContent = '–'; return; }
  ins.hidden = false;
  buildInspector();
}
function field(label, opts) {
  // opts: value, min, max, step | steps[], fmt(v), locked, apply(v)
  const wrap = document.createElement('div');
  wrap.className = 'field' + (opts.locked ? ' locked' : '');
  const id = 'f' + Math.random().toString(36).slice(2, 8);
  wrap.innerHTML = `<label for="${id}"></label><output></output><input type="range" id="${id}">`;
  wrap.querySelector('label').textContent = label;
  const input = wrap.querySelector('input'), out = wrap.querySelector('output');
  const steps = opts.steps;
  if (steps) {
    input.min = 0; input.max = steps.length - 1; input.step = 1;
    let idx = steps.findIndex(v => Math.abs(v - opts.value) < 1e-6);
    input.value = idx < 0 ? 0 : idx;
  } else { input.min = opts.min; input.max = opts.max; input.step = opts.step; input.value = opts.value; }
  const val = () => (steps ? steps[+input.value] : +input.value);
  const show = () => { out.textContent = opts.fmt(val()); };
  show();
  input.disabled = !!opts.locked;
  const inPuzzle = !!puzzle && puzzle.state !== 'won';
  let committed = opts.value;
  input.addEventListener('input', () => { show(); if (!inPuzzle) opts.apply(val()); });
  input.addEventListener('change', () => {
    if (!inPuzzle) { opts.apply(val()); return; }
    if (val() === committed) return;
    if (!canAct()) { // put it back
      if (steps) input.value = steps.indexOf(committed); else input.value = committed;
      show(); return;
    }
    committed = val();
    opts.apply(committed);
    spendMove();
  });
  return wrap;
}
function buildInspector() {
  const o = selected, body = $('insBody');
  body.innerHTML = '';
  const type = typeOf(o);
  const editable = (k) => !o.locked || (o.edit && o.edit.includes(k));
  const lockedByPuzzle = (k) => puzzle && puzzle.def.newSource && !o.locked && puzzle.def.newSource.lock.includes(k);
  const can = (k) => editable(k) && !lockedByPuzzle(k);
  let title = '';
  if (type === 'source') {
    title = o.kind === 'line' ? 'Plane waves' : o.kind === 'moving' ? 'Moving source' : 'Source';
    body.appendChild(field('Frequency', {
      value: o.f, min: 3, max: 20, step: 0.1, steps: o.fSteps,
      fmt: (v) => `${v.toFixed(1)} Hz · λ ${(RT_C / v / 10).toFixed(2)} cm`, locked: !can('f'),
      apply: (v) => { o.f = v; updateLambda(); },
    }));
    body.appendChild(field('Phase', {
      value: o.phase, min: 0, max: 345, step: 15, fmt: (v) => `${v}°`, locked: !can('phase'),
      apply: (v) => { o.phase = v; },
    }));
    body.appendChild(field('Amplitude', {
      value: o.amp, min: 0, max: 2, step: 0.05, fmt: (v) => v.toFixed(2), locked: !can('amp'),
      apply: (v) => { o.amp = v; },
    }));
    if (o.kind === 'moving') {
      body.appendChild(field('Speed', {
        value: o.speed, min: 0, max: MAX_SPEED_C, step: 0.05,
        fmt: (v) => `${(v * RT_C / 10).toFixed(1)} cm/s · ${v.toFixed(2)} c`, locked: !can('speed'),
        apply: (v) => { o.speed = v; },
      }));
      const n = document.createElement('p'); n.className = 'note';
      n.textContent = 'Ahead it sounds higher, behind lower. Above 1.00 c it outruns its own waves and draws a shock cone.';
      body.appendChild(n);
    }
    if (o.kind === 'line') {
      const n = document.createElement('p'); n.className = 'note';
      n.textContent = 'A straight line of sources in step, which makes straight (plane) waves.';
      body.appendChild(n);
    }
  } else if (type === 'barrier') {
    title = o.slits === 2 ? 'Double slit' : 'Single slit';
    if (!o.locked) {
      const row = document.createElement('div'); row.className = 'seg'; row.setAttribute('role', 'group');
      for (const n of [1, 2]) {
        const b = document.createElement('button'); b.className = 'btn'; b.textContent = n === 1 ? 'One slit' : 'Two slits';
        b.setAttribute('aria-pressed', o.slits === n);
        b.addEventListener('click', () => { o.slits = n; markStatic(true); buildInspector(); });
        row.appendChild(b);
      }
      body.appendChild(row);
    }
    body.appendChild(field('Slit width', {
      value: o.width, min: 4, max: 60, step: 1, fmt: (v) => `${cm(v).toFixed(2)} cm`, locked: !can('width'),
      apply: (v) => { o.width = v; markStatic(); },
    }));
    if (o.slits === 2) body.appendChild(field('Spacing', {
      value: o.sep, min: 12, max: 140, step: 1, steps: o.seps, fmt: (v) => `${cm(v).toFixed(2)} cm`, locked: !can('sep'),
      apply: (v) => { o.sep = v; markStatic(); },
    }));
  } else if (type === 'wall') {
    title = 'Wall';
    const n = document.createElement('p'); n.className = 'note';
    n.textContent = `${cm(Math.hypot(o.x2 - o.x1, o.y2 - o.y1)).toFixed(1)} cm long. Drag it to move it.`;
    body.appendChild(n);
  } else if (type === 'shallow') {
    title = 'Shallow water';
    body.appendChild(field('Depth', {
      value: o.depth, min: 0.15, max: 0.9, step: 0.05,
      fmt: (v) => `waves at ${(Math.sqrt(v) * RT_C / 10).toFixed(1)} cm/s`, locked: !can('depth'),
      apply: (v) => { o.depth = v; markStatic(); },
    }));
    body.appendChild(field('Size', {
      value: o.rx, min: 10, max: 160, step: 1, fmt: (v) => `${cm(2 * v).toFixed(1)} cm`, locked: !can('size'),
      apply: (v) => { const k = v / o.rx; o.rx = v; o.ry *= k; markStatic(); },
    }));
  } else if (type === 'ear') {
    title = 'Ear';
  }
  if (o.locked) {
    const n = document.createElement('p'); n.className = 'note';
    n.textContent = o.edit ? 'Part of the puzzle: only the sliders that are not marked fixed can change.' : 'Part of the puzzle, so it stays put.';
    body.appendChild(n);
  }
  if (!o.locked) {
    const row = document.createElement('div'); row.className = 'row';
    const del = document.createElement('button'); del.className = 'btn outline'; del.textContent = 'Remove';
    del.addEventListener('click', () => { if (puzzle && !canAct()) return; removeObject(o); if (puzzle) spendMove(); });
    row.appendChild(del);
    body.appendChild(row);
  }
  $('insTitle').textContent = title;
  updateLambda();
}
function updateLambda() {
  const o = selected;
  $('stLambda').textContent = o && o.f ? `${(RT_C / o.f / 10).toFixed(2)} cm` : '–';
}
$('insClose').addEventListener('click', () => select(null));

/* ================= Pointer ================= */
let gesture = null;
function hitTest(sx, sy) {
  const g = toGrid(sx, sy), px = 1 / view.s;      // cells per CSS pixel
  const near = 16 * px;
  if (scene.ear && Math.hypot(g.x - scene.ear.x, g.y - scene.ear.y) < near) return scene.ear;
  let best = null, bd = Infinity;
  for (const s of scene.sources) {
    const d = s.kind === 'line' ? (Math.abs(g.x - s.x) < 10 * px ? Math.abs(g.y - s.y) * 0.02 + Math.abs(g.x - s.x) : Infinity) : Math.hypot(g.x - s.x, g.y - s.y);
    if (d < near && d < bd) { best = s; bd = d; }
  }
  if (best) return best;
  for (const b of scene.barriers) if (Math.abs(g.x - b.x) < Math.max(4, 10 * px)) return b;
  for (const w of scene.walls) if (segDist(g.x, g.y, w.x1, w.y1, w.x2, w.y2) < Math.max(3, 10 * px)) return w;
  for (const h of scene.shallows) if (Math.hypot((g.x - h.x) / h.rx, (g.y - h.y) / h.ry) < 1) return h;
  return null;
}
function snapshot(o) { return JSON.parse(JSON.stringify(o)); }
ov.addEventListener('contextmenu', e => e.preventDefault());
ov.addEventListener('pointerdown', (e) => {
  if (gesture) return;
  try { ov.setPointerCapture(e.pointerId); } catch (err) {}
  const L = local(e);
  const g = toGrid(L.x, L.y);
  const hit = hitTest(L.x, L.y);
  if (tool === 'erase') {
    if (hit && !isLocked(hit)) { if (puzzle && !canAct()) return; removeObject(hit); if (puzzle) spendMove(); }
    else if (hit) toast('That is part of the puzzle.');
    return;
  }
  const grabbable = hit && (tool === 'move' || hit === scene.ear || typeOf(hit) === 'source' && tool !== 'wall');
  if (grabbable) {
    select(hit);
    gesture = { type: 'drag', obj: hit, id: e.pointerId, start: g, orig: snapshot(hit), moved: false, ghost: null };
    return;
  }
  if (!inTank(g)) { select(null); return; }
  gesture = { type: tool, id: e.pointerId, start: g, cur: g, moved: false };
});
ov.addEventListener('pointermove', (e) => {
  const L = local(e);
  if (!gesture || e.pointerId !== gesture.id) { hoverAt = L; return; }
  const g = toGrid(L.x, L.y);
  gesture.cur = g;
  const d = Math.hypot(g.x - gesture.start.x, g.y - gesture.start.y) * view.s;
  if (d > 4) gesture.moved = true;
  if (gesture.type === 'drag' && gesture.moved) {
    const o = gesture.obj, dx = g.x - gesture.start.x, dy = g.y - gesture.start.y, O = gesture.orig;
    if (o !== scene.ear && isLocked(o)) return;
    const ghost = puzzle && o !== scene.ear && puzzle.state !== 'won';
    const target = ghost ? (gesture.ghost || (gesture.ghost = snapshot(O))) : o;
    if ('x1' in O) { target.x1 = O.x1 + dx; target.y1 = O.y1 + dy; target.x2 = O.x2 + dx; target.y2 = O.y2 + dy; }
    else if (typeOf(o) === 'barrier') { target.x = clamp(O.x + dx, 4, RT_NX - 4); target.yc = clamp(O.yc + dy, 0, RT_NY); }
    else if (o.kind === 'line') { target.x = clamp(O.x + dx, 2, RT_NX - 2); target.y = clamp(O.y + dy, 0, RT_NY); }
    else { target.x = clamp(O.x + dx, 1, RT_NX - 1); target.y = clamp(O.y + dy, 1, RT_NY - 1); }
    if (!ghost && typeOf(o) !== 'source' && o !== scene.ear) markStatic();
  }
});
let hoverAt = null;
function endGesture(e) {
  if (!gesture || e.pointerId !== gesture.id) return;
  const G = gesture; gesture = null;
  if (e.type === 'pointercancel') {
    if (G.type === 'drag' && !G.ghost) { Object.assign(G.obj, G.orig); markStatic(true); }
    return;
  }
  const g = G.cur || G.start;
  if (G.type === 'drag') {
    const o = G.obj;
    if (o === scene.ear) { if (G.moved) resetEar(); return; }
    if (!G.moved || isLocked(o)) return;
    if (G.ghost) {
      if (typeOf(o) === 'wall') {
        const ok = wallAllowed(G.ghost.x1, G.ghost.y1, G.ghost.x2, G.ghost.y2);
        if (ok !== true) { toast(ok); return; }
      }
      if (!canAct()) return;
      Object.assign(o, G.ghost);
      if (typeOf(o) !== 'source') markStatic(true);
      spendMove();
      return;
    }
    if (typeOf(o) !== 'source') markStatic(true);
    return;
  }
  switch (G.type) {
    case 'move': select(null); break;
    case 'source': {
      if (!puzzleAllowsAdd() || !canAct()) return;
      const base = puzzle && puzzle.def.newSource ? puzzle.def.newSource : lastSource;
      const s = addSource({ x: clamp(g.x, 1, RT_NX - 1), y: clamp(g.y, 1, RT_NY - 1), f: base.f, phase: base.phase, amp: base.amp });
      select(s); spendMove(); tourDid('place');
      break;
    }
    case 'line': {
      if (!puzzleAllowsAdd() || !canAct()) return;
      const s = addSource({ kind: 'line', x: clamp(g.x, 2, RT_NX - 2), y: RT_NY / 2, f: lastSource.f, amp: 1 });
      select(s); spendMove(); tourDid('place');
      break;
    }
    case 'moving': {
      if (!puzzleAllowsAdd() || !canAct()) return;
      const dx = g.x - G.start.x, dy = g.y - G.start.y;
      const dir = G.moved ? Math.atan2(dy, dx) : 0;
      const s = addSource({ kind: 'moving', x: clamp(G.start.x, 6, RT_NX - 6), y: clamp(G.start.y, 6, RT_NY - 6), f: lastSource.f, amp: 1, speed: 0.5, dir });
      select(s); spendMove(); tourDid('place');
      break;
    }
    case 'wall': {
      if (!G.moved) break;
      let { x: x2, y: y2 } = g;
      const max = puzzle && puzzle.def.maxWall;
      const L = Math.hypot(x2 - G.start.x, y2 - G.start.y);
      if (max && L > max) { x2 = G.start.x + (x2 - G.start.x) * max / L; y2 = G.start.y + (y2 - G.start.y) * max / L; }
      if (Math.hypot(x2 - G.start.x, y2 - G.start.y) < 4) break;
      const ok = wallAllowed(G.start.x, G.start.y, x2, y2);
      if (ok !== true) { toast(ok); break; }
      if (!puzzleAllowsAdd() || !canAct()) return;
      addWall({ x1: G.start.x, y1: G.start.y, x2, y2 });
      markStatic(true); spendMove();
      break;
    }
    case 'slits': {
      if (!puzzleAllowsAdd() || !canAct()) return;
      const b = addBarrier({ x: clamp(g.x, 4, RT_NX - 4), yc: clamp(g.y, 20, RT_NY - 20), slits: 2, width: 10, sep: 60 });
      markStatic(true); select(b); spendMove();
      break;
    }
    case 'shallow': {
      if (!puzzleAllowsAdd() || !canAct()) return;
      const r = G.moved ? Math.max(10, Math.hypot(g.x - G.start.x, g.y - G.start.y)) : 50;
      const h = addShallow({ x: G.start.x, y: G.start.y, rx: r, ry: r });
      markStatic(true); select(h); spendMove();
      break;
    }
    case 'ear': {
      scene.ear = { x: clamp(g.x, 0, RT_NX), y: clamp(g.y, 0, RT_NY) };
      resetEar(); updateEarCard();
      if (!soundOn) setSound(true);
      break;
    }
  }
}
ov.addEventListener('pointerup', endGesture);
ov.addEventListener('pointercancel', endGesture);
const lastSource = { f: 10, phase: 0, amp: 1 };

/* ================= Buttons and keys ================= */
function setRunning(on) {
  running = on;
  $('playBtn').textContent = on ? 'Pause' : 'Play';
  $('playBtn').setAttribute('aria-pressed', !on);
  if (audio && !on) audio.g.gain.setTargetAtTime(0, audio.ctx.currentTime, 0.02);
}
function setView(v) {
  sim.view = v; prefs.view = v; savePrefs();
  $('viewHeight').setAttribute('aria-pressed', v === 0);
  $('viewInt').setAttribute('aria-pressed', v === 1);
}
$('playBtn').addEventListener('click', () => setRunning(!running));
$('slowBtn').addEventListener('click', () => { slow = !slow; $('slowBtn').setAttribute('aria-pressed', slow); });
$('viewHeight').addEventListener('click', () => { setView(0); tourDid('view'); });
$('viewInt').addEventListener('click', () => { setView(1); tourDid('view'); });
$('soundBtn').addEventListener('click', () => setSound(!soundOn));
$('earSoundBtn').addEventListener('click', () => setSound(!soundOn));
$('calmBtn').addEventListener('click', () => sim.clear());
$('clearBtn').addEventListener('click', () => { if (puzzle) return; clearScene(); scene.ear = null; updateEarCard(); sim.clear(); });
$('pzReset').addEventListener('click', () => puzzle && startPuzzle(puzzle.day));
$('pzLeave').addEventListener('click', leavePuzzle);
$('pzShare').addEventListener('click', shareResult);
$('pzHide').addEventListener('click', () => {
  const c = $('banner').classList.toggle('collapsed');
  $('pzHide').textContent = c ? 'Show text' : 'Hide text';
  layout();
});
window.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); setRunning(!running); }
  else if (k === 'v') setView(sim.view ? 0 : 1);
  else if (k === 'escape') select(null);
  else if ((k === 'delete' || k === 'backspace') && selected && !isLocked(selected)) { if (puzzle && !canAct()) return; removeObject(selected); if (puzzle) spendMove(); }
  else if (TOOL_KEYS[k]) { const b = document.querySelector(`[data-tool="${TOOL_KEYS[k]}"]`); if (b && !b.disabled) b.click(); }
});
// Remember the last-used source settings for the next one placed.
setInterval(() => { if (selected && selected.f && !selected.locked && !puzzle) Object.assign(lastSource, { f: selected.f, phase: selected.phase, amp: selected.amp }); }, 500);

/* ================= Panels ================= */
function openPanel(id) { closePanels(); const d = $(id); if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
function closePanels() { document.querySelectorAll('dialog.panel[open]').forEach(d => d.close ? d.close() : d.removeAttribute('open')); }
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closePanels));
document.querySelectorAll('dialog.panel').forEach(d => d.addEventListener('click', (e) => { if (e.target === d) closePanels(); }));
$('scenesBtn').addEventListener('click', () => openPanel('scenesPanel'));
$('learnBtn').addEventListener('click', () => openPanel('learnPanel'));
$('dailyBtn').addEventListener('click', () => { fillDailyPanel(); openPanel('dailyPanel'); });
function fillDailyPanel() {
  const today = rtDayKey(), p = rtPuzzle(today), st = rtStats(), h = rtReadHistory();
  const done = h[today];
  $('dailyToday').innerHTML = '';
  const t = document.createElement('div');
  t.innerHTML = `<h3></h3><p></p>`;
  t.querySelector('h3').textContent = `${dayLabel(today)} · ${p.title}`;
  t.querySelector('p').textContent = done ? `Solved in ${done.moves} move${done.moves === 1 ? '' : 's'}. You can play it again to try for fewer.` : `${p.goal} At most ${p.limit} moves.`;
  const row = document.createElement('div'); row.className = 'row';
  const go = document.createElement('button'); go.className = 'btn primary'; go.textContent = done ? 'Play again' : 'Play today’s puzzle';
  go.addEventListener('click', () => startPuzzle(today));
  row.appendChild(go);
  $('dailyToday').append(t, row);
  $('dailyStats').innerHTML = `<span>Streak <b>${st.streak}</b></span><span>Best <b>${st.best}</b></span><span>Solved <b>${st.solved}</b></span><span>Average <b>${st.solved ? st.average.toFixed(1) : '–'}</b> moves</span>`;
  const list = $('dailyArchive'); list.innerHTML = '';
  const first = rtDayNum(RT_DAILY_FIRST), now = rtDayNum(today);
  for (let n = now - 1; n >= Math.max(first, now - 7); n--) {
    const key = rtKeyOf(n), q = rtPuzzle(key);
    const li = document.createElement('li');
    li.innerHTML = '<b></b><span></span>';
    li.querySelector('b').textContent = dayLabel(key);
    li.querySelector('span').textContent = q.title;
    if (h[key]) { const d = document.createElement('i'); d.className = 'done'; d.textContent = `✓ ${h[key].moves}`; li.appendChild(d); }
    const b = document.createElement('button'); b.className = 'btn outline'; b.textContent = 'Play';
    b.addEventListener('click', () => startPuzzle(key));
    li.appendChild(b);
    list.appendChild(li);
  }
  if (!list.children.length) list.innerHTML = '<li><span>The first puzzle is today’s. Past ones will gather here.</span></li>';
}

/* ================= Toast ================= */
let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
}

/* ================= Tour ================= */
const TOUR = [
  { title: 'Welcome to Ripple Tank', text: 'This is a tank of water, worked out with the real wave equation as you watch. A minute of tour; skip it whenever you like.' },
  { title: 'Make a wave', text: 'Choose Source, then tap the water to drop a vibrating source in. Try it now.', wait: 'place', before: () => setTool('source'), target: () => '[data-tool="source"]' },
  { title: 'Tune it', text: 'Tap any source to change its frequency, phase and amplitude. Two sources in step make calm lines where their waves cancel.' },
  { title: 'Walls, slits and shallows', text: 'Draw walls, drop in a single or double slit, or make shallow water that slows waves down and bends them.', target: () => '#tools' },
  { title: 'See the pattern', text: 'Intensity shows wave energy averaged over time, so interference fringes stand still. Try it.', wait: 'view', target: () => '#viewInt' },
  { title: 'A puzzle a day, and the why', text: 'Daily has a new wave puzzle each day. Scenes has the classic set-ups, and How waves work explains them.', target: () => '.top-btns' },
];
let tourAt = -1;
function startTour() { tourAt = 0; showTourStep(); }
function endTour() {
  tourAt = -1; $('tour').hidden = true; $('tourRing').hidden = true;
  try { localStorage.setItem('rt-tour', 'seen'); } catch (e) {}
}
function showTourStep() {
  const step = TOUR[tourAt];
  if (!step) { endTour(); return; }
  if (step.before) step.before();
  $('tour').hidden = false;
  $('tourTitle').textContent = step.title;
  $('tourText').textContent = step.text;
  $('tourStep').textContent = `${tourAt + 1} of ${TOUR.length}`;
  $('tourNext').textContent = tourAt === TOUR.length - 1 ? 'Done' : step.wait ? 'Skip this step' : 'Next';
  placeTourRing(step);
}
function placeTourRing(step) {
  const ring = $('tourRing');
  const el = step && step.target ? document.querySelector(step.target()) : null;
  const r = el && el.getBoundingClientRect();
  if (!r || !r.width) { ring.hidden = true; return; }
  ring.hidden = false;
  Object.assign(ring.style, { left: `${r.left - 5}px`, top: `${r.top - 5}px`, width: `${r.width + 10}px`, height: `${r.height + 10}px` });
  // Keep the tour card away from what it points at.
  $('tour').style.top = r.top > H / 2 ? '' : `${Math.min(H - 220, r.bottom + 16)}px`;
}
function tourDid(what) {
  if (tourAt < 0 || TOUR[tourAt].wait !== what) return;
  tourAt++; setTimeout(showTourStep, 600);
}
$('tourNext').addEventListener('click', () => { tourAt++; showTourStep(); });
$('tourSkip').addEventListener('click', endTour);
$('tourBtn').addEventListener('click', () => { if (puzzle) leavePuzzle(); startTour(); });

/* ================= Drawing the overlay ================= */
function drawOverlay(now) {
  octx.clearRect(0, 0, W, H);
  const s = view.s;
  // Tank rim and scale bar.
  const a = toScreen(0, 0), b = toScreen(RT_NX, RT_NY);
  octx.strokeStyle = 'rgba(140,205,235,0.22)'; octx.lineWidth = 1;
  octx.strokeRect(Math.min(a.x, b.x) - 0.5, Math.min(a.y, b.y) - 0.5, Math.abs(b.x - a.x) + 1, Math.abs(b.y - a.y) + 1);
  {
    const cells = 50 / RT_CELL_MM;          // 5 cm
    const p0 = toScreen(10, RT_NY - 10), p1 = toScreen(10 + cells, RT_NY - 10);
    octx.strokeStyle = 'rgba(228,242,247,0.75)'; octx.lineWidth = 2;
    octx.beginPath(); octx.moveTo(p0.x, p0.y); octx.lineTo(p1.x, p1.y); octx.stroke();
    octx.fillStyle = 'rgba(228,242,247,0.8)'; octx.font = '11px ' + getComputedStyle(document.body).fontFamily;
    octx.textAlign = 'center';
    const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    octx.fillText('5 cm', mid.x + (view.portrait ? 16 : 0), mid.y - (view.portrait ? 0 : 6));
  }
  // Puzzle marks.
  if (puzzle) {
    const p = puzzle.def, pulse = 0.5 + 0.5 * Math.sin(now / 300);
    const ring = (x, y, r, col, label) => {
      const c = toScreen(x, y);
      octx.strokeStyle = col; octx.lineWidth = 2;
      octx.beginPath(); octx.arc(c.x, c.y, r, 0, TAU); octx.stroke();
      octx.globalAlpha = 0.4 + 0.4 * pulse;
      octx.beginPath(); octx.arc(c.x, c.y, r + 5, 0, TAU); octx.stroke();
      octx.globalAlpha = 1;
      octx.beginPath(); octx.moveTo(c.x - 4, c.y); octx.lineTo(c.x + 4, c.y); octx.moveTo(c.x, c.y - 4); octx.lineTo(c.x, c.y + 4); octx.stroke();
      if (label) { octx.fillStyle = col; octx.font = '600 11px system-ui, sans-serif'; octx.textAlign = 'center'; octx.fillText(label, c.x, c.y - r - 9); }
    };
    if (p.kind === 'quiet') ring(p.mark.x, p.mark.y, 11, '#ffffff', 'make it still');
    if (p.kind === 'slits') {
      const t0 = toScreen(p.screenX, 0), t1 = toScreen(p.screenX, RT_NY);
      octx.setLineDash([3, 6]); octx.strokeStyle = 'rgba(255,255,255,0.25)'; octx.lineWidth = 1;
      octx.beginPath(); octx.moveTo(t0.x, t0.y); octx.lineTo(t1.x, t1.y); octx.stroke(); octx.setLineDash([]);
      ring(p.lit.x, p.lit.y, 10, '#7fe0a8', 'bright');
      ring(p.dark.x, p.dark.y, 10, '#ff8a7a', 'dark');
    }
    if (p.kind === 'harbour') {
      const c = toScreen(p.boat.x, p.boat.y);
      octx.setLineDash([4, 5]); octx.strokeStyle = 'rgba(255,255,255,0.45)'; octx.lineWidth = 1.5;
      octx.beginPath(); octx.arc(c.x, c.y, p.boat.r * s, 0, TAU); octx.stroke(); octx.setLineDash([]);
      drawBoat(c.x, c.y, Math.max(8, 6 * s), now);
    }
    if (celebrate) {
      const t = (now - celebrate.t0) / 1600;
      if (t > 1) celebrate = null;
      else {
        const pt = p.kind === 'quiet' ? p.mark : p.kind === 'harbour' ? p.boat : p.lit;
        const c = toScreen(pt.x, pt.y);
        for (let i = 0; i < 3; i++) {
          const tt = t - i * 0.15; if (tt < 0) continue;
          octx.strokeStyle = `rgba(127,224,168,${(1 - tt) * 0.9})`; octx.lineWidth = 3;
          octx.beginPath(); octx.arc(c.x, c.y, 12 + tt * 120, 0, TAU); octx.stroke();
        }
      }
    }
  }
  // Shallows outline.
  for (const h of scene.shallows) {
    octx.strokeStyle = h === selected ? '#9fd8ff' : 'rgba(200,230,160,0.35)';
    octx.setLineDash([5, 5]); octx.lineWidth = 1.2;
    octx.beginPath();
    for (let i = 0; i <= 48; i++) {
      const t = i / 48 * TAU, c = toScreen(h.x + Math.cos(t) * h.rx, h.y + Math.sin(t) * h.ry);
      i ? octx.lineTo(c.x, c.y) : octx.moveTo(c.x, c.y);
    }
    octx.stroke(); octx.setLineDash([]);
  }
  // Selection outlines for walls and barriers.
  for (const w of scene.walls) if (w === selected) {
    const p0 = toScreen(w.x1, w.y1), p1 = toScreen(w.x2, w.y2);
    octx.strokeStyle = '#9fd8ff'; octx.lineWidth = 2; octx.setLineDash([4, 4]);
    octx.beginPath(); octx.moveTo(p0.x, p0.y); octx.lineTo(p1.x, p1.y); octx.stroke(); octx.setLineDash([]);
  }
  for (const bar of scene.barriers) {
    if (bar === selected) {
      const p0 = toScreen(bar.x, 0), p1 = toScreen(bar.x, RT_NY);
      octx.strokeStyle = '#9fd8ff'; octx.lineWidth = 1.5; octx.setLineDash([4, 6]);
      octx.beginPath(); octx.moveTo(p0.x, p0.y); octx.lineTo(p1.x, p1.y); octx.stroke(); octx.setLineDash([]);
    }
    if (bar.locked && bar.edit) { const c = toScreen(bar.x, 12); badge(c.x, c.y, 'tap'); }
  }
  // Sources.
  for (const src of scene.sources) drawSource(src, now);
  // Ear.
  if (scene.ear) drawEar(scene.ear);
  // Ghost of a drag in progress (puzzles apply changes on release).
  if (gesture && gesture.ghost) {
    octx.globalAlpha = 0.55;
    const gh = gesture.ghost;
    if ('x1' in gh) {
      const p0 = toScreen(gh.x1, gh.y1), p1 = toScreen(gh.x2, gh.y2);
      const ok = wallAllowed(gh.x1, gh.y1, gh.x2, gh.y2) === true;
      octx.strokeStyle = ok ? '#e8e4da' : '#ff8a7a'; octx.lineWidth = Math.max(2, 2 * WALL_HALF * s); octx.lineCap = 'round';
      octx.beginPath(); octx.moveTo(p0.x, p0.y); octx.lineTo(p1.x, p1.y); octx.stroke();
    } else drawSource(Object.assign({}, gesture.obj, gh), now, true);
    octx.globalAlpha = 1;
  }
  // Tool previews.
  if (gesture && gesture.type === 'wall' && gesture.moved) {
    let { x: x2, y: y2 } = gesture.cur;
    const max = puzzle && puzzle.def.maxWall;
    const L = Math.hypot(x2 - gesture.start.x, y2 - gesture.start.y);
    if (max && L > max) { x2 = gesture.start.x + (x2 - gesture.start.x) * max / L; y2 = gesture.start.y + (y2 - gesture.start.y) * max / L; }
    const ok = wallAllowed(gesture.start.x, gesture.start.y, x2, y2) === true;
    const p0 = toScreen(gesture.start.x, gesture.start.y), p1 = toScreen(x2, y2);
    octx.strokeStyle = ok ? 'rgba(232,228,218,0.85)' : 'rgba(255,138,122,0.9)'; octx.lineWidth = Math.max(2, 2 * WALL_HALF * s); octx.lineCap = 'round';
    octx.beginPath(); octx.moveTo(p0.x, p0.y); octx.lineTo(p1.x, p1.y); octx.stroke();
    octx.fillStyle = '#e4f2f7'; octx.font = '600 11px system-ui, sans-serif'; octx.textAlign = 'left';
    octx.fillText(`${cm(Math.hypot(x2 - gesture.start.x, y2 - gesture.start.y)).toFixed(1)} cm`, p1.x + 10, p1.y - 8);
  }
  if (gesture && gesture.type === 'moving' && gesture.moved) {
    const p0 = toScreen(gesture.start.x, gesture.start.y), p1 = toScreen(gesture.cur.x, gesture.cur.y);
    arrow(p0.x, p0.y, p1.x, p1.y, '#ffb35c');
  }
  if (gesture && gesture.type === 'shallow' && gesture.moved) {
    const r = Math.hypot(gesture.cur.x - gesture.start.x, gesture.cur.y - gesture.start.y) * s;
    const c = toScreen(gesture.start.x, gesture.start.y);
    octx.strokeStyle = 'rgba(200,230,160,0.7)'; octx.setLineDash([5, 5]); octx.lineWidth = 1.5;
    octx.beginPath(); octx.arc(c.x, c.y, r, 0, TAU); octx.stroke(); octx.setLineDash([]);
  }
}
function badge(x, y, text) {
  octx.font = '600 10px system-ui, sans-serif';
  const w = octx.measureText(text).width + 10;
  octx.fillStyle = 'rgba(7,24,36,0.85)'; octx.strokeStyle = 'rgba(159,216,255,0.6)'; octx.lineWidth = 1;
  octx.beginPath(); octx.roundRect ? octx.roundRect(x - w / 2, y - 8, w, 16, 8) : octx.rect(x - w / 2, y - 8, w, 16); octx.fill(); octx.stroke();
  octx.fillStyle = '#9fd8ff'; octx.textAlign = 'center'; octx.textBaseline = 'middle'; octx.fillText(text, x, y + 0.5); octx.textBaseline = 'alphabetic';
}
function arrow(x0, y0, x1, y1, col) {
  const a = Math.atan2(y1 - y0, x1 - x0);
  octx.strokeStyle = col; octx.fillStyle = col; octx.lineWidth = 2;
  octx.beginPath(); octx.moveTo(x0, y0); octx.lineTo(x1, y1); octx.stroke();
  octx.beginPath(); octx.moveTo(x1, y1);
  octx.lineTo(x1 - 9 * Math.cos(a - 0.4), y1 - 9 * Math.sin(a - 0.4));
  octx.lineTo(x1 - 9 * Math.cos(a + 0.4), y1 - 9 * Math.sin(a + 0.4)); octx.closePath(); octx.fill();
}
function drawSource(src, now, ghost) {
  const sel = src === selected && !ghost;
  if (src.kind === 'line') {
    const p0 = toScreen(src.x, 0), p1 = toScreen(src.x, RT_NY), c = toScreen(src.x, src.y);
    octx.strokeStyle = sel ? '#9fd8ff' : 'rgba(255,179,92,0.75)'; octx.lineWidth = 2; octx.setLineDash([2, 5]);
    octx.beginPath(); octx.moveTo(p0.x, p0.y); octx.lineTo(p1.x, p1.y); octx.stroke(); octx.setLineDash([]);
    octx.fillStyle = '#ffb35c'; octx.beginPath(); octx.arc(c.x, c.y, 6, 0, TAU); octx.fill();
    if (sel) { octx.strokeStyle = '#9fd8ff'; octx.lineWidth = 2; octx.beginPath(); octx.arc(c.x, c.y, 10, 0, TAU); octx.stroke(); }
    if (src.locked && src.edit) badge(c.x + (view.portrait ? 0 : 22), c.y + (view.portrait ? 18 : 0), 'tap');
    return;
  }
  const c = toScreen(src.x, src.y);
  const ph = TAU * src.f * sim.time + src.phase * Math.PI / 180;
  const r = 5 + 1.5 * Math.sin(ph) * Math.min(1, src.amp);
  octx.fillStyle = src.amp > 0 ? '#ffb35c' : '#8eaab8';
  octx.beginPath(); octx.arc(c.x, c.y, r, 0, TAU); octx.fill();
  octx.fillStyle = '#fff4dc'; octx.beginPath(); octx.arc(c.x, c.y, 2, 0, TAU); octx.fill();
  octx.strokeStyle = sel ? '#9fd8ff' : 'rgba(255,255,255,0.45)'; octx.lineWidth = sel ? 2 : 1;
  octx.beginPath(); octx.arc(c.x, c.y, 10, 0, TAU); octx.stroke();
  if (src.kind === 'moving' && src.speed > 0) {
    const L = 14 + 18 * Math.min(1.6, src.speed);
    const e = toScreen(src.x + Math.cos(src.dir) * L / view.s, src.y + Math.sin(src.dir) * L / view.s);
    const dx = e.x - c.x, dy = e.y - c.y, d = Math.hypot(dx, dy) || 1;
    arrow(c.x + dx / d * 12, c.y + dy / d * 12, e.x, e.y, 'rgba(255,179,92,0.9)');
  }
  if (src.locked) { octx.fillStyle = 'rgba(255,255,255,0.7)'; octx.font = '10px system-ui'; octx.textAlign = 'center'; octx.fillText('fixed', c.x, c.y + 22); }
}
function drawEar(e) {
  const c = toScreen(e.x, e.y);
  octx.fillStyle = 'rgba(7,24,36,0.85)'; octx.strokeStyle = e === selected ? '#9fd8ff' : '#5fe0d0'; octx.lineWidth = 2;
  octx.beginPath(); octx.arc(c.x, c.y, 11, 0, TAU); octx.fill(); octx.stroke();
  octx.strokeStyle = '#5fe0d0'; octx.lineWidth = 1.6; octx.lineCap = 'round';
  octx.beginPath(); octx.arc(c.x + 0.5, c.y - 1.5, 4.5, Math.PI * 0.95, Math.PI * 2.25); octx.stroke();
  octx.beginPath(); octx.moveTo(c.x + 4.6, c.y + 0.3); octx.quadraticCurveTo(c.x + 2, c.y + 3, c.x + 1.2, c.y + 5.5); octx.stroke();
  if (soundOn) {
    const lv = clamp(ear.env / AMP_REF, 0, 2);
    octx.strokeStyle = `rgba(95,224,208,${0.25 + 0.35 * Math.min(1, lv)})`;
    octx.beginPath(); octx.arc(c.x, c.y, 14 + 6 * Math.min(1, lv), 0, TAU); octx.stroke();
  }
}
function drawBoat(x, y, k, now) {
  const bob = Math.sin(now / 400) * 0.08;
  octx.save(); octx.translate(x, y); octx.rotate(bob);
  octx.fillStyle = '#f2e3c6'; octx.strokeStyle = '#3a2a18'; octx.lineWidth = 1;
  octx.beginPath(); octx.moveTo(-k, -k * 0.1); octx.lineTo(k, -k * 0.1); octx.lineTo(k * 0.6, k * 0.5); octx.lineTo(-k * 0.6, k * 0.5); octx.closePath(); octx.fill(); octx.stroke();
  octx.beginPath(); octx.moveTo(0, -k * 0.1); octx.lineTo(0, -k * 1.4); octx.stroke();
  octx.fillStyle = '#ff8a7a'; octx.beginPath(); octx.moveTo(0, -k * 1.35); octx.lineTo(k * 0.75, -k * 0.35); octx.lineTo(0, -k * 0.35); octx.closePath(); octx.fill();
  octx.restore();
}

/* ================= Exposure ================= */
// Like a camera, the colours adapt to how big the waves are: an 8 × 8 grid of
// sample points (away from the sources themselves, where the height is huge)
// sets the scale so typical waves fill the colour range. It changes only the
// picture, never the water.
let exposurePending = false;
function exposurePoints() {
  const pts = [];
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const x = (i + 0.5) / 8 * RT_NX, y = (j + 0.5) / 8 * RT_NY;
    if (scene.sources.some(s => s.kind === 'line' ? Math.abs(x - s.x) < 20 : Math.hypot(x - s.x, y - s.y) < 30)) continue;
    pts.push([x, y]);
  }
  return pts;
}
function autoExpose(res) {
  exposurePending = false;
  const amps = res.map(r => Math.sqrt(2 * Math.max(r.I, 0))).sort((a, b) => a - b);
  if (!amps.length) return;
  const P = Math.max(amps[Math.floor(amps.length * 0.8)], 0.02);
  const g = clamp(0.8 / P, 1, 30), ig = clamp(1.5 / P, 1.5, 60);
  // Darken quickly, brighten slowly: a calm tank never winds the gain up so
  // far that the first ripples flare in, and big waves never blow out.
  sim.gain += (g - sim.gain) * (g > sim.gain ? 0.03 : 0.2);
  sim.igain += (ig - sim.igain) * (ig > sim.igain ? 0.03 : 0.2);
}

/* ================= Main loop ================= */
// Tank time runs at real speed (667 steps a second) whatever the frame rate;
// a slow frame does more steps, never fewer, up to a limit that stops a
// stalled tab from trying to catch up minutes at once.
let lastNow = performance.now(), acc = 0, frameNo = 0;
const perf = { steps: 0, ms: 0 };
const ema = (k, v) => { perf[k] += (v - perf[k]) * 0.05; };
function frame(now) {
  requestAnimationFrame(frame);
  const dtReal = Math.min(0.1, (now - lastNow) / 1000); lastNow = now;
  frameNo++;
  let n = 0;
  if (warm > 0) { n = Math.min(warm, 140); warm -= n; }
  else if (running) {
    acc += dtReal * (slow ? 0.25 : 1) * RT_STEPS_PER_S;
    n = Math.floor(acc); acc -= n;
    if (n > 90) { n = 90; acc = 0; }
  }
  const t0 = performance.now();
  const tracing = !!scene.ear && warm === 0;
  let traced = 0;
  for (let i = 0; i < n; i++) {
    sim.step(stepSources());
    if (tracing && traced < RT_TRACE_W) sim.trace([scene.ear.x, scene.ear.y], traced++);
  }
  if (traced) sim.readTrace(traced, feedEar);
  if (puzzle && puzzle.state === 'warming' && warm === 0) puzzle.state = 'measuring';
  if (puzzle && !probePending && (puzzle.state === 'measuring' || frameNo % 3 === 0) && puzzle.state !== 'warming') {
    probePending = true;
    sim.probe(puzzleProbes(), handleProbes);
  }
  if (frameNo % 10 === 0 && !exposurePending) {
    exposurePending = true;
    sim.probe(exposurePoints(), autoExpose);
  }
  sim.render(blitMatrix(), W, H, glCanvas.width, glCanvas.height);
  sim.poll();
  ema('steps', n); ema('ms', performance.now() - t0);
  drawOverlay(now);
  if (frameNo % 2 === 0) drawScope();
  if (frameNo % 6 === 0) $('stTime').textContent = `${sim.time.toFixed(1)} s`;
}
window.__rt = { sim, scene, perf, get puzzle() { return puzzle; }, startPuzzle, loadScene, rtPuzzle };

/* ================= Start ================= */
window.addEventListener('resize', () => { layout(); if (tourAt >= 0) placeTourRing(TOUR[tourAt]); });
if (window.ResizeObserver && document.querySelector('.site-bar')) new ResizeObserver(() => layout()).observe(document.querySelector('.site-bar'));
window.addEventListener('load', () => layout());
glCanvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); toast('The graphics chip reset. Reload the page to carry on.'); });
layout();
setView(prefs.view === 1 ? 1 : 0);
setTool('move');
const q = new URLSearchParams(location.search);
if (q.has('daily')) {
  const d = q.get('daily');
  const today = rtDayKey();
  startPuzzle(RT_DATE_RE.test(d || '') && d <= today && d >= RT_DAILY_FIRST ? d : today);
} else {
  loadScene('two');
  let seen = false;
  try { seen = !!localStorage.getItem('rt-tour'); } catch (e) {}
  if (!seen) setTimeout(startTour, 700);
}
requestAnimationFrame(frame);
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
