/* Continental Drift — the page: drawing, touch and mouse, panels, the daily
   puzzle's streak and share line, the tour. The simulation itself runs in
   worker.js; this file only sees the snapshots it sends back. */
(function () {
'use strict';
const { W, H, N, DEG, R_KM, RES } = CD;
const $ = (id) => document.getElementById(id);

/* ---------------- Storage (all keys start cd-) ---------------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
const settings = Object.assign({ view: null, layers: { bound: true, plates: false, motion: true, quakes: true, hot: true }, speed: 1 }, store.get('cd-settings', {}));
const saveSettings = () => store.set('cd-settings', settings);

/* ---------------- Worker ---------------- */
const worker = new Worker('worker.js');
let snap = null, pending = false, scene = 'earth', dirty = true;
let running = true;
const SPEEDS = [0.5, 1, 2, 4, 8];
let speedIdx = Math.max(0, SPEEDS.indexOf(settings.speed)); if (speedIdx < 0) speedIdx = 1;

worker.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'frame') onFrame(m);
  else if (m.type === 'progress') { const f = (m.t - m.from) / (m.to - m.from); $('loaderBar').classList.add('det'); $('loaderBar').style.width = Math.round(100 * f) + '%'; $('loaderText').textContent = `Running the plates… ${fmtTime(m.t)}`; }
  else if (m.type === 'note') toast(m.text, m.bad);
  else if (m.type === 'split') { toast('Split! The two halves are pulling apart: watch a rift open into new ocean.'); tourDid('split'); }
  else if (m.type === 'inspect') showInspect(m.info);
  else if (m.type === 'error') { console.error(m.text); toast('Something went wrong in the simulation.', true); }
};

function loadScene(name, opts) {
  scene = name;
  pending = true;
  showLoader(name === 'daily' ? 'Making today’s world…' : name === 'history' ? 'Assembling Pangaea…' : 'Making the world…');
  quakesVis.length = 0;
  closeInspect();
  const msg = { type: 'load', scene: name, seaShift: +$('seaSlider').value || 0 };
  if (name === 'daily') msg.day = CDDaily.dayKey();
  if (name === 'random') msg.seed = (Math.random() * 1e9) >>> 0;
  worker.postMessage(msg);
  running = true; updatePlay();
  document.querySelectorAll('[data-scene]').forEach(b => b.setAttribute('aria-current', b.dataset.scene === name ? 'true' : 'false'));
}

let lastPuzzle = null, firstFrame = true;
function onFrame(m) {
  pending = false;
  if (m.puzzle) lastPuzzle = m.puzzle;
  snap = m;
  dirty = true;
  hideLoader();
  if (firstFrame) { firstFrame = false; maybeStartTour(); }
  for (const q of m.quakes) if (q.M >= 6.8) quakesVis.push({ ...q, born: performance.now() });
  if (quakesVis.length > 80) quakesVis.splice(0, quakesVis.length - 80);
  const big = m.quakes.filter(q => q.M >= 8.6).sort((a, b) => b.M - a.M)[0];
  if (big && performance.now() - lastQuakeToast > 9000) {
    lastQuakeToast = performance.now();
    toast(`M${big.M.toFixed(1)} earthquake on a ${quakeName(big.type)}`);
  }
  updateHud();
}
let lastQuakeToast = 0;
const quakeName = (t) => ({ transform: 'transform fault', subduction: 'subduction zone (a megathrust)', collision: 'collision zone', ridge: 'mid-ocean ridge' }[t] || t);

/* ---------------- HUD ---------------- */
function fmtTime(t) {
  if (snap && snap.mode === 'history' || scene === 'history') {
    const r = Math.round(t);
    if (Math.abs(r) < 1) return 'Today';
    return r < 0 ? `${-r} Myr ago` : `+${r} Myr`;
  }
  return `${Math.round(t)} Myr`;
}
function updateHud() {
  if (!snap) return;
  const hist = snap.mode === 'history';
  $('timeLabel').textContent = hist ? 'When' : snap.puzzleOn ? 'Time' : 'Elapsed';
  $('timeVal').textContent = hist ? fmtTime(snap.t) : `${Math.round(snap.t - (snap.daily ? snap.daily.startT : 0))} Myr`;
  const s = Math.round(snap.sea * 1000);
  $('seaVal').textContent = `${s > 0 ? '+' : s < 0 ? '−' : '±'}${Math.abs(s)} m`;
  $('quakeVal').textContent = snap.biggest ? `M${snap.biggest.M.toFixed(1)}` : '–';
  $('modeLabel').textContent = hist ? (snap.kinematic ? 'Earth’s history' : 'Earth’s history · yours now') : snap.puzzleOn ? 'Today’s puzzle' : ({ earth: 'Earth today', pangaea: 'Pangaea sandbox', random: 'A new world', history: 'Sandbox' }[scene] || 'Sandbox');
  // history card
  $('historyCard').hidden = !(hist && snap.history && !eraHidden);
  $('eraShow').hidden = !(hist && snap.history && eraHidden);
  if (hist && snap.history) updateHistory();
  // daily card
  $('dailyCard').hidden = !snap.puzzleOn;
  if (snap.puzzleOn) updateDaily();
  document.body.classList.toggle('kinematic', !!snap.kinematic);
}

/* ---------------- History ---------------- */
let eraHidden = false;
function eraAt(t) { const eras = snap.history.eras; let e = eras[0]; for (const x of eras) if (t >= x[0] - 0.01) e = x; return e; }
let tlBuilt = false, lastEra = null;
function buildTimeline() {
  const tl = $('timeline');
  tl.querySelectorAll('button,.now').forEach(b => b.remove());
  const { start, end, eras } = snap.history;
  for (const [t, title] of eras) {
    const b = document.createElement('button');
    b.style.left = (100 * (t - start) / (end - start)) + '%';
    b.title = `${title} (${fmtTime(t)})`;
    b.setAttribute('aria-label', `Jump to ${title}, ${fmtTime(t)}`);
    b.dataset.t = t;
    b.addEventListener('click', () => jumpTo(t));
    tl.appendChild(b);
  }
  const now = document.createElement('div'); now.className = 'now'; now.style.left = (100 * (0 - start) / (end - start)) + '%'; tl.appendChild(now);
  tlBuilt = true;
}
function updateHistory() {
  if (!tlBuilt) buildTimeline();
  const { start, end } = snap.history;
  const f = (snap.t - start) / (end - start);
  $('tlFill').style.width = (100 * Math.max(0, Math.min(1, f))) + '%';
  $('timeline').querySelectorAll('button').forEach(b => b.classList.toggle('past', +b.dataset.t <= snap.t + 0.01));
  const e = eraAt(snap.t);
  if (e !== lastEra) { lastEra = e; $('eraTitle').textContent = e[0] === 0 ? e[1] : `${e[1]} · ${fmtTime(e[0])}`; $('eraText').textContent = e[2]; }
  $('histRelease').hidden = !snap.kinematic;
  if (snap.t >= end - 0.01 && running) { running = false; updatePlay(); toast('That’s 250 million years from now. Press Back to Pangaea to watch again, or take over the plates.'); }
}
function jumpTo(t) {
  if (!snap) return;
  if (t > snap.t + 0.5) { showLoader('Running the plates…'); pending = true; worker.postMessage({ type: 'ff', to: t, from: snap.t }); }
  else { // back in time: rebuild and run forward
    showLoader('Assembling Pangaea…'); pending = true;
    worker.postMessage({ type: 'load', scene: 'history', seaShift: +$('seaSlider').value || 0 });
    if (t > -249) worker.postMessage({ type: 'ff', to: t, from: -250 });
  }
}
$('histRestart').addEventListener('click', () => { tlBuilt = false; loadScene('history'); });
$('histRelease').addEventListener('click', () => { worker.postMessage({ type: 'release' }); toast('The plates are yours now: they keep their current motion until you push them.'); });
$('eraHide').addEventListener('click', () => { eraHidden = true; updateHud(); });
$('eraShow').addEventListener('click', () => { eraHidden = false; updateHud(); });

/* ---------------- Daily puzzle ---------------- */
function readDaily() { const h = store.get('cd-daily', {}); return h && typeof h === 'object' && !Array.isArray(h) ? h : {}; }
function rememberSolve(day, moves, myr) {
  const h = readDaily(), old = h[day];
  if (old && (old.moves < moves || (old.moves === moves && old.myr <= myr))) return;
  h[day] = { moves, myr: Math.round(myr * 10) / 10 };
  const keys = Object.keys(h).sort(); while (keys.length > 400) delete h[keys.shift()];
  store.set('cd-daily', h);
}
function streaks() {
  const h = readDaily();
  const nums = Object.keys(h).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).map(CDDaily.dayNum).sort((a, b) => a - b);
  let best = 0, run = 0, prev = null;
  for (const n of nums) { run = prev !== null && n === prev + 1 ? run + 1 : 1; best = Math.max(best, run); prev = n; }
  const set = new Set(nums), today = CDDaily.dayNum(CDDaily.dayKey());
  let cur = 0; for (let n = set.has(today) ? today : today - 1; set.has(n); n--) cur++;
  return { cur, best, solvedToday: set.has(today) };
}
let resultShown = false;
function updateDaily() {
  const pz = lastPuzzle, d = snap.daily, ch = snap.check;
  if (!pz || !d) return;
  $('dEmoji').textContent = pz.emoji; $('dTitle').textContent = pz.title; $('dDay').textContent = pz.day;
  $('dGoal').textContent = pz.goal;
  $('dMoves').textContent = d.moves;
  $('dMyr').textContent = Math.min(pz.limit, Math.round(snap.t - d.startT));
  $('dLimit').textContent = pz.limit;
  if (ch) { $('dProgress').textContent = ch.text; $('dBar').style.width = Math.round(100 * (ch.frac || 0)) + '%'; }
  const st = streaks();
  $('dStreak').textContent = st.cur ? `🔥 ${st.cur}` : '';
  const res = $('dResult');
  if (d.done) {
    res.hidden = false; res.className = 'result win';
    res.textContent = `Solved in ${d.result.moves} move${d.result.moves === 1 ? '' : 's'} and ${Math.round(d.result.myr)} million years.`;
    $('dShare').hidden = false;
    if (!resultShown) { resultShown = true; rememberSolve(pz.day, d.result.moves, d.result.myr); running = false; updatePlay(); setTimeout(showResult, 700); }
  } else if (d.failed) {
    res.hidden = false; res.className = 'result lose';
    res.textContent = `Out of time: ${pz.limit} million years have passed. Start again and try another way.`;
    $('dShare').hidden = true;
    if (running) { running = false; updatePlay(); }
  } else { res.hidden = true; $('dShare').hidden = true; }
}
function shareUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }
function showResult() {
  const pz = lastPuzzle, d = snap.daily; if (!pz || !d || !d.result) return;
  const st = streaks();
  $('rMoves').textContent = d.result.moves; $('rMyr').textContent = Math.round(d.result.myr) + ' Myr';
  $('rStreak').textContent = st.cur; $('rBest').textContent = st.best;
  $('rNote').textContent = `${pz.title}: done. A new puzzle comes at midnight UTC. Fewer moves is better; then less time.`;
  $('rShare').textContent = CDDaily.shareText(pz, d.result, st.cur, shareUrl());
  $('rMsg').textContent = '';
  openSheet('resultPanel');
}
async function share() {
  const text = $('rShare').textContent || (snap && snap.daily && snap.daily.result ? CDDaily.shareText(lastPuzzle, snap.daily.result, streaks().cur, shareUrl()) : '');
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ text }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  copyText(text);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); $('rMsg').textContent = 'Copied. Paste it anywhere.'; toast('Result copied'); }
  catch (e) { $('rMsg').textContent = 'Couldn’t copy: select the text above instead.'; }
}
$('rShareBtn').addEventListener('click', share);
$('rCopy').addEventListener('click', () => copyText($('rShare').textContent));
$('dShare').addEventListener('click', showResult);
$('dRetry').addEventListener('click', () => { resultShown = false; loadScene('daily'); });
$('dExit').addEventListener('click', () => loadScene('earth'));
function dailyBlurb() {
  const st = streaks();
  $('dailyBlurb').textContent = st.solvedToday ? `Solved today${st.cur > 1 ? ` · 🔥 ${st.cur}-day streak` : ''}. Try for fewer moves.` : st.cur ? `🔥 ${st.cur}-day streak: keep it going` : 'A new tectonic challenge every day';
}

/* ---------------- View ---------------- */
const canvas = $('map'), ctx = canvas.getContext('2d');
let DPR = 1, CW = 0, CH = 0;
const view = { mode: 'map', lon: 0, lat: 0, zoom: 1, glon: 0, glat: 15, gzoom: 1 };
let chromeTop = 0, chromeBottom = 0;
function measureChrome() {
  const bar = document.querySelector('.site-bar');
  chromeTop = bar ? Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) : 0;
  const tabs = bar && bar.querySelector('.menu-nav');
  chromeBottom = tabs && getComputedStyle(tabs).position === 'fixed' ? Math.max(0, Math.round(window.innerHeight - tabs.getBoundingClientRect().top)) : 0;
  document.documentElement.style.setProperty('--cd-top', chromeTop + 'px');
  document.documentElement.style.setProperty('--cd-bottom', chromeBottom + 'px');
}
function resize() {
  measureChrome();
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  CW = window.innerWidth; CH = Math.max(1, window.innerHeight - chromeTop - chromeBottom);
  canvas.width = Math.round(CW * DPR); canvas.height = Math.round(CH * DPR);
  globeKey = '';
  clampView(); dirty = true;
}
window.addEventListener('resize', resize);
// On thievery.co.uk the site bar arrives with the page and can change height (fonts, its own script).
function watchBar() {
  const bar = document.querySelector('.site-bar');
  if (!bar || typeof ResizeObserver === 'undefined') return;
  new ResizeObserver(() => resize()).observe(bar);
  const tabs = bar.querySelector('.menu-nav');
  if (tabs) new ResizeObserver(() => resize()).observe(tabs);
}
window.addEventListener('load', resize);
// The map: pixels per degree at zoom 1 make the whole world fit the width (or, on a
// tall phone, fill most of the height and pan sideways round the world).
function baseScale() { return Math.max(CW / 360, (CH * 0.62) / 180); }
function mapScale() { return baseScale() * view.zoom; }
function clampView() {
  view.zoom = Math.max(1, Math.min(10, view.zoom));
  view.gzoom = Math.max(0.6, Math.min(6, view.gzoom));
  if (!Number.isFinite(view.lat)) view.lat = 0;
  if (!Number.isFinite(view.lon)) view.lon = 0;
  const s = mapScale();
  if (!(s > 0) || !(CH > 0)) return;   // a hidden window has no size yet
  const halfH = CH / 2 / s;
  const maxLat = Math.max(0, 90 - halfH);
  view.lat = Math.max(-maxLat, Math.min(maxLat, view.lat));
  view.lon = ((view.lon + 180) % 360 + 360) % 360 - 180;
  view.glat = Math.max(-85, Math.min(85, view.glat));
  view.glon = ((view.glon + 180) % 360 + 360) % 360 - 180;
}
const wrap180 = (x) => ((x + 180) % 360 + 360) % 360 - 180;
function globeR() { return Math.min(CW, CH - 120) * 0.43 * view.gzoom; }
function globeCenter() { return [CW / 2, (CH - 40) / 2]; }
function globeAxes() {
  const f = CD.vecLL(view.glat, view.glon);
  const e = [-Math.sin(view.glon * DEG), Math.cos(view.glon * DEG), 0];
  const n = CD.cross(f, e);
  return { f, e, n };
}
/** Screen point → [lat, lon], or null off the globe. */
function unproject(x, y) {
  if (view.mode === 'map') {
    const s = mapScale();
    const lat = view.lat + (CH / 2 - y) / s, lon = wrap180(view.lon + (x - CW / 2) / s);
    if (lat > 90 || lat < -90) return null;
    return [lat, lon];
  }
  const R = globeR(), [cx, cy] = globeCenter();
  const nx = (x - cx) / R, ny = (cy - y) / R, d = nx * nx + ny * ny;
  if (d > 1) return null;
  const nz = Math.sqrt(1 - d), { f, e, n } = globeAxes();
  return CD.llVec([e[0] * nx + n[0] * ny + f[0] * nz, e[1] * nx + n[1] * ny + f[1] * nz, e[2] * nx + n[2] * ny + f[2] * nz]);
}
/** [lat, lon] → screen points (map may give several, wrapped), or [] if hidden. */
function project(lat, lon) {
  if (view.mode === 'map') {
    const s = mapScale();
    const y = CH / 2 - (lat - view.lat) * s;
    const x0 = CW / 2 + wrap180(lon - view.lon) * s;
    const out = [];
    for (const k of [-1, 0, 1]) { const x = x0 + k * 360 * s; if (x > -200 && x < CW + 200) out.push([x, y]); }
    return out;
  }
  const v = CD.vecLL(lat, lon), { f, e, n } = globeAxes();
  const z = CD.dot(v, f); if (z < 0) return [];
  const R = globeR(), [cx, cy] = globeCenter();
  return [[cx + CD.dot(v, e) * R, cy - CD.dot(v, n) * R]];
}
function setView(mode, remember) {
  view.mode = mode;
  if (remember) { settings.view = mode; saveSettings(); }
  $('viewLabel').textContent = mode === 'map' ? 'Globe' : 'Map';
  $('viewBtn').setAttribute('aria-label', mode === 'map' ? 'Switch to the globe' : 'Switch to the flat map');
  dirty = true;
}
$('viewBtn').addEventListener('click', () => {
  // keep looking at the same place
  if (view.mode === 'map') { view.glon = view.lon; view.glat = Math.max(-60, Math.min(60, view.lat)); setView('globe', true); }
  else { view.lon = view.glon; view.lat = view.glat * 0.5; setView('map', true); }
});

/* ---------------- Colour ---------------- */
const STOPS = [[-11, '#040b1e'], [-7.5, '#081a40'], [-5.5, '#0f2b5c'], [-4, '#18427f'], [-2.5, '#24619f'], [-1, '#3b8cc0'], [-0.15, '#6cc0dc'], [-0.001, '#9edbe6'],
  [0, '#4f8a4a'], [0.25, '#5f9a52'], [0.7, '#93a660'], [1.3, '#b9a067'], [2.2, '#a07a52'], [3.2, '#85664f'], [4.3, '#9c948c'], [5.4, '#e4e4e2'], [8, '#ffffff']];
const LUT_MIN = -11, LUT_MAX = 8, LUT_N = 2048;
const LUT = new Uint8Array(LUT_N * 3);
(function () {
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const st = STOPS.map(([h, c]) => [h, hex(c)]);
  for (let k = 0; k < LUT_N; k++) {
    const h = LUT_MIN + (LUT_MAX - LUT_MIN) * k / (LUT_N - 1);
    let a = 0; while (a < st.length - 2 && st[a + 1][0] <= h) a++;
    const [h0, c0] = st[a], [h1, c1] = st[a + 1];
    const u = Math.max(0, Math.min(1, (h - h0) / (h1 - h0)));
    for (let ch = 0; ch < 3; ch++) LUT[k * 3 + ch] = Math.round(c0[ch] + (c1[ch] - c0[ch]) * u);
  }
})();
// Draw at least two pixels per degree: upsample a 1° grid 2x, draw a finer one as is.
const UP = RES >= 2 ? 1 : 2;
const RW = W * UP, RH = H * UP;
const off = document.createElement('canvas'); off.width = RW; off.height = RH;
const offCtx = off.getContext('2d');
const img = offCtx.createImageData(RW, RH);
const buf32 = new Uint32Array(img.data.buffer);
const hRel = new Float32Array(RW * RH);
function hueRGB(h) { const k = (n) => { const x = (n + h / 60) % 6; return 1 - Math.max(0, Math.min(1, Math.min(x, 4 - x))); }; return [k(5) * 255, k(3) * 255, k(1) * 255]; }
const BCOL = [null, [255, 224, 102], [255, 95, 109], [255, 159, 67], [199, 155, 255]];

function renderBuffer() {
  const e = snap.elev, sea = snap.sea, own = snap.owner, bt = snap.btype;
  // 1. heights relative to the sea (bilinear when upsampling)
  if (UP === 1) for (let k = 0; k < N; k++) hRel[k] = e[k] - sea;
  else for (let Y = 0; Y < RH; Y++) {
    const v = (Y + 0.5) / 2 - 0.5, j0 = Math.max(0, Math.floor(v)), j1 = Math.min(H - 1, j0 + 1), fy = Math.max(0, Math.min(1, v - j0));
    for (let X = 0; X < RW; X++) {
      const u = (X + 0.5) / 2 - 0.5; let i0 = Math.floor(u); const fx = u - i0;
      if (i0 < 0) i0 += W; const i1 = (i0 + 1) % W;
      const a = e[j0 * W + i0], b = e[j0 * W + i1], c = e[j1 * W + i0], d = e[j1 * W + i1];
      hRel[Y * RW + X] = (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy - sea;
    }
  }
  const L = settings.layers;
  const tints = snap.plates.map(p => hueRGB(p.hue));
  for (let Y = 0; Y < RH; Y++) {
    const lat = 90 - (Y + 0.5) * 180 / RH;
    const polar = Math.abs(lat) > 64 ? Math.min(1, (Math.abs(lat) - 64) / 8) : 0;
    const yu = Math.max(0, Y - 1), yd = Math.min(RH - 1, Y + 1);
    for (let X = 0; X < RW; X++) {
      const k = Y * RW + X, h = hRel[k];
      const xl = X ? k - 1 : k + RW - 1, xr = X < RW - 1 ? k + 1 : k - RW + 1;
      let li = Math.round((h - LUT_MIN) / (LUT_MAX - LUT_MIN) * (LUT_N - 1)); li = li < 0 ? 0 : li >= LUT_N ? LUT_N - 1 : li;
      let r = LUT[li * 3], g = LUT[li * 3 + 1], b = LUT[li * 3 + 2];
      // hillshade, light from the north-west
      const gx = hRel[xr] - hRel[xl], gy = hRel[yd * RW + X] - hRel[yu * RW + X];
      const sh = h > 0 ? 1 + Math.max(-0.45, Math.min(0.45, (-gx + gy) * 0.55)) : 1 + Math.max(-0.2, Math.min(0.2, (-gx + gy) * 0.12));
      r *= sh; g *= sh; b *= sh;
      if (polar && h > 0) { const p = polar * 0.85; r += (236 - r) * p; g += (242 - g) * p; b += (246 - b) * p; }
      const c = UP === 1 ? k : Math.floor(Y / 2) * W + Math.floor(X / 2);
      if (L.plates) { const t = tints[own[c]]; if (t) { r = r * 0.68 + t[0] * 0.32; g = g * 0.68 + t[1] * 0.32; b = b * 0.68 + t[2] * 0.32; } }
      if (L.bound && bt[c]) {
        // draw the edge itself: only pixels on the side touching another plate
        const i = c % W, j = (c - i) / W;
        const right = j * W + (i + 1) % W, down = j < H - 1 ? c + W : c;
        const onEdge = UP === 1 ? own[right] !== own[c] || own[down] !== own[c] : ((X & 1) && own[right] !== own[c]) || ((Y & 1) && own[down] !== own[c]);
        if (onEdge) { const bc = BCOL[bt[c]]; r = bc[0]; g = bc[1]; b = bc[2]; }
      }
      buf32[k] = 0xff000000 | (Math.min(255, b) << 16) | (Math.min(255, g) << 8) | Math.min(255, r);
    }
  }
  offCtx.putImageData(img, 0, 0);
}

/* ---------------- Globe ---------------- */
let globeKey = '', gSize = 0, gIdx = null, gShade = null, gCanvas = null, gCtx = null, gImg = null, g32 = null;
function buildGlobe() {
  const R = globeR();
  gSize = Math.max(64, Math.min(Math.round(2 * R * DPR), 900));
  const key = [gSize, view.glat.toFixed(2), view.glon.toFixed(2)].join(',');
  if (key === globeKey) return;
  globeKey = key;
  if (!gCanvas || gCanvas.width !== gSize) {
    gCanvas = document.createElement('canvas'); gCanvas.width = gCanvas.height = gSize;
    gCtx = gCanvas.getContext('2d'); gImg = gCtx.createImageData(gSize, gSize); g32 = new Uint32Array(gImg.data.buffer);
    gIdx = new Int32Array(gSize * gSize); gShade = new Float32Array(gSize * gSize);
  }
  const { f, e, n } = globeAxes();
  const light = CD.norm([-0.35, 0.45, 0.82]);
  for (let y = 0; y < gSize; y++) {
    const ny = 1 - 2 * (y + 0.5) / gSize;
    for (let x = 0; x < gSize; x++) {
      const nx = 2 * (x + 0.5) / gSize - 1, d = nx * nx + ny * ny, k = y * gSize + x;
      if (d > 1) { gIdx[k] = -1; continue; }
      const nz = Math.sqrt(1 - d);
      const wx = e[0] * nx + n[0] * ny + f[0] * nz, wy = e[1] * nx + n[1] * ny + f[1] * nz, wz = e[2] * nx + n[2] * ny + f[2] * nz;
      const lat = Math.asin(Math.max(-1, Math.min(1, wz))), lon = Math.atan2(wy, wx);
      let X = Math.floor((lon + Math.PI) / (2 * Math.PI) * RW); if (X >= RW) X = RW - 1;
      let Y = Math.floor((Math.PI / 2 - lat) / Math.PI * RH); if (Y >= RH) Y = RH - 1;
      gIdx[k] = Y * RW + X;
      gShade[k] = 0.55 + 0.45 * Math.max(0, nx * light[0] + ny * light[1] + nz * light[2]) + 0.12 * nz;
    }
  }
}
function renderGlobe() {
  buildGlobe();
  for (let k = 0; k < gIdx.length; k++) {
    const i = gIdx[k];
    if (i < 0) { g32[k] = 0; continue; }
    const c = buf32[i], s = gShade[k];
    const r = Math.min(255, (c & 255) * s), g = Math.min(255, ((c >> 8) & 255) * s), b = Math.min(255, ((c >> 16) & 255) * s);
    g32[k] = 0xff000000 | (b << 16) | (g << 8) | r;
  }
  gCtx.putImageData(gImg, 0, 0);
}

/* ---------------- Drawing ---------------- */
const quakesVis = [];
function draw(now) {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = '#060d18'; ctx.fillRect(0, 0, CW, CH);
  if (!snap) return;
  if (dirty) { renderBuffer(); if (view.mode === 'globe') globeKey = globeKey; }
  if (view.mode === 'map') {
    const s = mapScale();
    ctx.imageSmoothingEnabled = view.zoom < 3;
    const x0 = CW / 2 - (view.lon + 180) * s, y0 = CH / 2 - (90 - view.lat) * s;
    for (let k = -1; k <= 1; k++) { const x = x0 + k * 360 * s; if (x + 360 * s < 0 || x > CW) continue; ctx.drawImage(off, x, y0, 360 * s, 180 * s); }
  } else {
    const R = globeR(), [cx, cy] = globeCenter();
    const glow = ctx.createRadialGradient(cx, cy, R * 0.98, cx, cy, R * 1.12);
    glow.addColorStop(0, 'rgba(120,190,255,0.35)'); glow.addColorStop(1, 'rgba(120,190,255,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, R * 1.12, 0, Math.PI * 2); ctx.fill();
    if (dirty || gCanvas == null || globeKeyChanged()) renderGlobe();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(gCanvas, cx - R, cy - R, 2 * R, 2 * R);
  }
  dirty = false;
  const L = settings.layers;
  if (L.motion) drawMotion();
  if (L.hot) drawHotspots(now);
  if (snap.marks) drawMarks(now);
  if (L.quakes) drawQuakes(now);
  drawGesture();
}
let lastGlobeKey = '';
function globeKeyChanged() { const k = [view.glat.toFixed(2), view.glon.toFixed(2), view.gzoom.toFixed(3), CW, CH].join(); if (k !== lastGlobeKey) { lastGlobeKey = k; return true; } return false; }

function arrow(x0, y0, x1, y1, col, w) {
  const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy); if (l < 2) return;
  const ux = dx / l, uy = dy / l, hs = Math.min(9, 3 + l * 0.3) * (w / 2);
  ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1 - ux * hs * 0.8, y1 - uy * hs * 0.8); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - ux * hs * 1.6 - uy * hs, y1 - uy * hs * 1.6 + ux * hs); ctx.lineTo(x1 - ux * hs * 1.6 + uy * hs, y1 - uy * hs * 1.6 - ux * hs); ctx.closePath(); ctx.fill();
}
function drawMotion() {
  const step = view.mode === 'map' ? Math.max(8, Math.round(70 / mapScale() / 2) * 2) : 12;
  const own = snap.owner, pl = snap.plates;
  ctx.globalAlpha = 0.85;
  for (let lat = -80; lat <= 80; lat += step) {
    const lstep = step / Math.max(0.35, Math.cos(lat * DEG));
    for (let lon = -180; lon < 180; lon += lstep) {
      const c = CD.cellLL(lat, lon), p = pl[own[c]];
      if (!p) continue;
      const wmag = Math.hypot(p.w[0], p.w[1], p.w[2]); if (wmag < 1e-6) continue;
      const r = CD.vecLL(lat, lon);
      const v = CD.cross(p.w, r);                 // rad/Myr direction
      const spd = CD.len(v) * R_KM / 10;          // cm/yr
      if (spd < 0.3) continue;
      // where this point will be in 10 Myr, scaled for visibility
      const k = Math.min(1, spd / 12) * 6 * DEG / CD.len(v);
      const r2 = CD.norm(CD.add(r, CD.scale(v, k)));
      const [lat2, lon2] = CD.llVec(r2);
      const a = project(lat, lon), b = project(lat2, lon2);
      for (let m = 0; m < Math.min(a.length, b.length); m++) {
        let [x1, y1] = b[m]; const [x0, y0] = a[m];
        if (view.mode === 'map' && Math.abs(x1 - x0) > CW / 2) continue;
        arrow(x0, y0, x1, y1, 'rgba(255,255,255,0.9)', 1.6);
      }
    }
  }
  ctx.globalAlpha = 1;
}
function drawHotspots(now) {
  const pulse = 0.5 + 0.5 * Math.sin(now / 400);
  for (const h of snap.hotspots) for (const [x, y] of project(h.lat, h.lon)) {
    ctx.beginPath(); ctx.arc(x, y, 7 + pulse * 3, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,90,40,0.25)'; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 3.6, 0, Math.PI * 2); ctx.fillStyle = '#ff6a3a'; ctx.fill();
    ctx.lineWidth = 1.2; ctx.strokeStyle = '#ffd2b0'; ctx.stroke();
  }
}
function drawQuakes(now) {
  for (let i = quakesVis.length - 1; i >= 0; i--) {
    const q = quakesVis[i], age = (now - q.born) / 1600;
    if (age > 1) { quakesVis.splice(i, 1); continue; }
    const size = 3 + (q.M - 6.5) * 4;
    for (const [x, y] of project(q.lat, q.lon)) {
      ctx.globalAlpha = 1 - age;
      ctx.strokeStyle = q.type === 'transform' ? '#e2ccff' : '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, size * (0.4 + age * 1.6), 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}
function drawMarks(now) {
  for (const m of snap.marks) {
    if (m.type === 'zone') {
      // a ring of the zone's true radius
      const pts = [];
      const c = CD.vecLL(m.lat, m.lon), ref = Math.abs(c[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      const u = CD.norm(CD.cross(c, ref)), w = CD.cross(c, u), ang = m.radius * DEG;
      for (let k = 0; k <= 48; k++) {
        const t = k / 48 * Math.PI * 2;
        const v = CD.add(CD.scale(c, Math.cos(ang)), CD.add(CD.scale(u, Math.sin(ang) * Math.cos(t)), CD.scale(w, Math.sin(ang) * Math.sin(t))));
        pts.push(CD.llVec(v));
      }
      const copies = project(m.lat, m.lon).length;
      for (let cp = 0; cp < copies; cp++) {
        ctx.beginPath(); let started = false, last = null;
        for (const [la, lo] of pts) {
          const p = project(la, lo); if (!p.length) { started = false; continue; }
          const q = p[Math.min(cp, p.length - 1)];
          if (started && last && Math.abs(q[0] - last[0]) < CW / 2) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]);
          started = true; last = q;
        }
        ctx.setLineDash([7, 5]); ctx.lineDashOffset = -now / 60;
        ctx.lineWidth = 2.5; ctx.strokeStyle = '#7fe0a8'; ctx.stroke(); ctx.setLineDash([]);
      }
    } else {
      for (const [x, y] of project(m.lat, m.lon)) {
        ctx.fillStyle = '#7fe0a8'; ctx.strokeStyle = '#0b1a12'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y - 16, 7, Math.PI * 0.75, Math.PI * 2.25); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y - 16, 2.6, 0, Math.PI * 2); ctx.fillStyle = '#0b1a12'; ctx.fill();
      }
    }
  }
}

/* ---------------- Tools and gestures ---------------- */
let tool = 'look';
function setTool(t) {
  tool = t;
  document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t ? 'true' : 'false'));
  canvas.className = 'tool-' + t;
  const hints = {
    look: 'Drag to move around, pinch or scroll to zoom, tap anywhere to see what’s there.',
    push: 'Drag on a plate the way you want it to go. A longer drag pushes faster.',
    split: 'Draw a line right across a plate to rift it in two.',
    hotspot: 'Tap to put a mantle plume under the plates (tap one again to remove it).',
  };
  setHint(snap && snap.kinematic && (t === 'push' || t === 'split') ? 'In history mode the plates follow the reconstruction. Press “Take over the plates” to push them yourself.' : hints[t]);
}
document.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
let hintTimer = 0;
function setHint(text) { const h = $('hint'); h.innerHTML = text; h.style.opacity = 1; clearTimeout(hintTimer); hintTimer = setTimeout(() => { h.style.opacity = 0; }, 7000); }

const pointers = new Map();
let gesture = null;   // {kind, ...}
function pos(e) { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
canvas.addEventListener('pointerdown', (e) => {
  try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
  const p = pos(e);
  pointers.set(e.pointerId, { x: p[0], y: p[1], x0: p[0], y0: p[1] });
  if (pointers.size === 2) { startPinch(); return; }
  if (pointers.size > 2) return;
  const ll = unproject(p[0], p[1]);
  const panButton = e.button === 1 || e.button === 2 || e.shiftKey || spaceDown;
  if (panButton || tool === 'look' || !ll) gesture = { kind: 'pan', x: p[0], y: p[1], sx: p[0], sy: p[1], t: performance.now(), ll };
  else if (tool === 'push') gesture = { kind: 'push', a: ll, b: ll, sx: p[0], sy: p[1] };
  else if (tool === 'split') gesture = { kind: 'split', a: ll, b: ll, sx: p[0], sy: p[1] };
  else gesture = { kind: 'tap', ll, sx: p[0], sy: p[1] };
  canvas.classList.toggle('dragging', gesture.kind === 'pan');
});
canvas.addEventListener('pointermove', (e) => {
  const pt = pointers.get(e.pointerId); if (!pt) return;
  const p = pos(e); pt.x = p[0]; pt.y = p[1];
  if (gesture && gesture.kind === 'pinch') { movePinch(); return; }
  if (!gesture) return;
  if (gesture.kind === 'pan') { panBy(p[0] - gesture.x, p[1] - gesture.y); gesture.x = p[0]; gesture.y = p[1]; }
  else if (gesture.kind === 'push' || gesture.kind === 'split') { const ll = unproject(p[0], p[1]); if (ll) { gesture.b = ll; gesture.ex = p[0]; gesture.ey = p[1]; } }
});
function endPointer(e) {
  const pt = pointers.get(e.pointerId); if (!pt) return;
  pointers.delete(e.pointerId);
  canvas.classList.remove('dragging');
  if (gesture && gesture.kind === 'pinch') { if (pointers.size === 0) gesture = null; return; }
  if (!gesture) return;
  const g = gesture; gesture = null;
  const moved = Math.hypot(pt.x - pt.x0, pt.y - pt.y0);
  if (e.type === 'pointercancel') return;
  if (moved < 8) { tap(g.ll || g.a); return; }
  if (g.kind === 'push') doPush(g);
  else if (g.kind === 'split') doSplit(g);
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
  zoomAt(pos(e), f);
}, { passive: false });
let spaceDown = false;

function panBy(dx, dy) {
  if (view.mode === 'map') { const s = mapScale(); view.lon -= dx / s; view.lat += dy / s; }
  else { const R = globeR(); view.glon -= dx / R / DEG; view.glat += dy / R / DEG; }
  clampView(); dirty = dirty || view.mode === 'globe';
}
function zoomAt([x, y], f) {
  if (view.mode === 'map') {
    const before = unproject(x, y);
    view.zoom *= f; clampView();
    const after = unproject(x, y);
    if (before && after) { view.lon -= wrap180(after[1] - before[1]); view.lat -= after[0] - before[0]; clampView(); }
  } else { view.gzoom *= f; clampView(); }
}
function startPinch() {
  const [a, b] = [...pointers.values()];
  gesture = { kind: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
}
function movePinch() {
  const [a, b] = [...pointers.values()]; if (!b) return;
  const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
  panBy(cx - gesture.cx, cy - gesture.cy);
  if (gesture.d > 10) zoomAt([cx, cy], d / gesture.d);
  gesture.d = d; gesture.cx = cx; gesture.cy = cy;
}

/** Great-circle distance in km. */
function arcKm(a, b) { return Math.acos(Math.max(-1, Math.min(1, CD.dot(CD.vecLL(a[0], a[1]), CD.vecLL(b[0], b[1]))))) * R_KM; }
const pushSpeed = (km) => Math.max(1, Math.min(20, km / 300));  // cm/yr: a 3,000 km drag is 10 cm/yr
function plateAt(ll) { if (!snap) return null; const c = CD.cellLL(ll[0], ll[1]); return snap.plates[snap.owner[c]] || null; }
function doPush(g) {
  if (snap.kinematic) { toast('In history mode the reconstruction moves the plates. Press “Take over the plates” first.', true); return; }
  const p = plateAt(g.a); if (!p) return;
  const km = arcKm(g.a, g.b); if (km < 40) return;
  const r = CD.vecLL(g.a[0], g.a[1]), r2 = CD.vecLL(g.b[0], g.b[1]);
  const sp = pushSpeed(km);
  worker.postMessage({ type: 'push', pid: p.id, r, d: CD.sub(r2, r), speed: sp * 10 });
  toast(`${p.name} plate: now moving ${sp.toFixed(1)} cm a year`);
  if (!running) { running = true; updatePlay(); }
  tourDid('push');
}
function doSplit(g) {
  if (snap.kinematic) { toast('In history mode the reconstruction moves the plates. Press “Take over the plates” first.', true); return; }
  if (arcKm(g.a, g.b) < 300) { toast('Draw a longer line right across the plate.', true); return; }
  worker.postMessage({ type: 'split', a: CD.vecLL(g.a[0], g.a[1]), b: CD.vecLL(g.b[0], g.b[1]), spread: 25 });
  if (!running) { running = true; updatePlay(); }
}
function tap(ll) {
  if (!ll) return;
  if (tool === 'hotspot') { worker.postMessage({ type: 'hotspot', lat: ll[0], lon: ll[1] }); tourDid('hotspot'); return; }
  worker.postMessage({ type: 'inspect', lat: ll[0], lon: ll[1] });
  inspectLL = ll;
}
function drawGesture() {
  const g = gesture;
  if (!g || (g.kind !== 'push' && g.kind !== 'split') || g.ex == null) return;
  const a = project(g.a[0], g.a[1]), b = project(g.b[0], g.b[1]);
  if (!a.length || !b.length) return;
  // pick the pair of copies closest together
  let best = null;
  for (const p of a) for (const q of b) { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (!best || d < best.d) best = { p, q, d }; }
  const [x0, y0] = best.p, [x1, y1] = best.q;
  if (g.kind === 'push') {
    arrow(x0, y0, x1, y1, '#f2b45a', 4);
    const km = arcKm(g.a, g.b);
    label(x1 + 10, y1 - 10, `${pushSpeed(km).toFixed(1)} cm/yr`);
  } else {
    // The rift follows the great circle between the two ends, which is a curve
    // on the globe and the map, so draw that rather than the straight drag.
    const va = CD.vecLL(g.a[0], g.a[1]), vb = CD.vecLL(g.b[0], g.b[1]);
    const ang = Math.acos(Math.max(-1, Math.min(1, CD.dot(va, vb)))), s = Math.sin(ang);
    ctx.setLineDash([10, 6]); ctx.lineWidth = 3; ctx.strokeStyle = '#ffe066';
    ctx.beginPath();
    let prev = [x0, y0], pen = false;
    for (let i = 0, n = 48; i <= n; i++) {
      const t = i / n, wa = s > 1e-6 ? Math.sin((1 - t) * ang) / s : 1 - t, wb = s > 1e-6 ? Math.sin(t * ang) / s : t;
      const [lat, lon] = CD.llVec([va[0] * wa + vb[0] * wb, va[1] * wa + vb[1] * wb, va[2] * wa + vb[2] * wb]);
      const pts = project(lat, lon);
      if (!pts.length) { pen = false; continue; }
      let q = pts[0];
      for (const p of pts) if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) < Math.hypot(q[0] - prev[0], q[1] - prev[1])) q = p;
      if (pen && Math.hypot(q[0] - prev[0], q[1] - prev[1]) > CW / 2) pen = false;
      if (pen) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]);
      pen = true; prev = q;
    }
    ctx.stroke(); ctx.setLineDash([]);
    label(x1 + 10, y1 - 10, 'rift here');
  }
}
function label(x, y, text) {
  ctx.font = '600 13px system-ui, sans-serif';
  const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = 'rgba(8,19,32,0.85)'; ctx.fillRect(x - 2, y - 15, w, 22);
  ctx.fillStyle = '#fff'; ctx.fillText(text, x + 4, y + 1);
}

/* ---------------- Inspect card ---------------- */
let inspectLL = null, inspectPid = -1;
function showInspect(info) {
  if (!info) { closeInspect(); return; }
  inspectPid = info.plate.id;
  const ll = inspectLL;
  const rgb = hueRGB(info.plate.hue);
  $('iSw').style.background = `rgb(${rgb.map(Math.round).join(',')})`;
  $('iName').textContent = `${info.plate.name} plate`;
  $('iWhere').textContent = ll ? `${Math.abs(ll[0]).toFixed(0)}°${ll[0] >= 0 ? 'N' : 'S'} ${Math.abs(ll[1]).toFixed(0)}°${ll[1] >= 0 ? 'E' : 'W'}` : '';
  const h = Math.round(info.height * 1000);
  $('iHeight').textContent = h >= 0 ? `${h.toLocaleString()} m up` : `${(-h).toLocaleString()} m deep`;
  $('iCrust').textContent = info.cont > 0.5 ? (info.volc > 1 ? 'continental, volcanic' : 'continental') : info.volc > 1 ? 'ocean, volcanic' : 'ocean floor';
  $('iThick').textContent = `${info.thick.toFixed(0)} km`;
  $('iAgeL').hidden = $('iAge').hidden = info.age == null;
  if (info.age != null) $('iAge').textContent = `${Math.max(0, info.age).toFixed(0)} Myr`;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  $('iMove').textContent = info.speed < 0.05 ? 'still' : `${info.speed.toFixed(1)} cm/yr ${dirs[Math.round(info.heading / 45) % 8]}`;
  $('iEdge').textContent = info.boundary ? { ridge: 'ridge', subduction: 'subduction', collision: 'collision', transform: 'transform fault' }[info.boundary] : 'inside the plate';
  let note = '';
  if (info.boundary === 'subduction') note = 'Ocean floor is diving under here: a trench on the ocean side, volcanoes inland.';
  else if (info.boundary === 'collision') note = 'Two continents are crumpling into each other: mountains are rising.';
  else if (info.boundary === 'ridge') note = 'The plates are parting: new sea floor is being made.';
  else if (info.boundary === 'transform') note = 'The plates grind sideways past each other: earthquake country.';
  else if (info.thick > 50) note = 'Thick crust floats high: this is mountain country.';
  else if (info.age != null && info.age < 10) note = 'Young sea floor: still hot, so it sits high.';
  $('iNote').textContent = note; $('iNote').hidden = !note;
  $('iStop').hidden = info.speed < 0.05 || (snap && snap.kinematic);
  $('info').hidden = false;
}
function closeInspect() { $('info').hidden = true; inspectPid = -1; }
$('iClose').addEventListener('click', closeInspect);
$('iStop').addEventListener('click', () => { if (inspectPid >= 0) { worker.postMessage({ type: 'stop', pid: inspectPid }); toast('Plate stopped'); closeInspect(); } });

/* ---------------- Controls ---------------- */
function updatePlay() {
  $('playIcon').innerHTML = running ? '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/>' : '<path d="M7 4.5v15l12.5-7.5z"/>';
  $('playBtn').setAttribute('aria-label', running ? 'Pause' : 'Play');
}
$('playBtn').addEventListener('click', () => { running = !running; updatePlay(); });
function updateSpeed() { $('speedBtn').textContent = (SPEEDS[speedIdx] < 1 ? '½' : SPEEDS[speedIdx]) + '×'; settings.speed = SPEEDS[speedIdx]; saveSettings(); }
$('speedBtn').addEventListener('click', () => { speedIdx = (speedIdx + 1) % SPEEDS.length; updateSpeed(); });

function openSheet(id) { $(id).hidden = false; const b = $(id).querySelector('[data-close]'); if (b) b.focus(); }
function closeSheets() { document.querySelectorAll('.scrim').forEach(s => { s.hidden = true; }); }
document.querySelectorAll('.scrim').forEach(s => {
  s.addEventListener('click', (e) => { if (e.target === s || e.target.closest('[data-close]')) s.hidden = true; });
});
$('menuBtn').addEventListener('click', () => { dailyBlurb(); openSheet('menu'); });
$('learnBtn').addEventListener('click', () => { closeSheets(); openSheet('learn'); });
$('tourBtn').addEventListener('click', () => { closeSheets(); startTour(); });
$('stopAllBtn').addEventListener('click', () => { if (snap && snap.kinematic) { toast('Take over the plates first.', true); return; } worker.postMessage({ type: 'stopAll' }); closeSheets(); toast('Every plate stopped'); });
document.querySelectorAll('[data-scene]').forEach(b => b.addEventListener('click', () => { closeSheets(); tlBuilt = false; resultShown = false; eraHidden = false; loadScene(b.dataset.scene); if (b.dataset.scene === 'history') setTool('look'); }));
const layerIds = { bound: 'lyBound', plates: 'lyPlates', motion: 'lyMotion', quakes: 'lyQuakes', hot: 'lyHot' };
for (const k in layerIds) {
  const el = $(layerIds[k]); el.checked = !!settings.layers[k];
  el.addEventListener('change', () => { settings.layers[k] = el.checked; saveSettings(); dirty = true; });
}
let seaTimer = 0;
$('seaSlider').addEventListener('input', () => {
  const v = +$('seaSlider').value;
  $('seaOut').textContent = `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v)} m`;
  clearTimeout(seaTimer); seaTimer = setTimeout(() => worker.postMessage({ type: 'sea', m: v }), 60);
});
window.addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input,textarea')) return;
  if (e.key === 'Escape') { closeSheets(); closeInspect(); return; }
  if (!document.querySelector('.scrim:not([hidden])')) {
    if (e.key === ' ') { e.preventDefault(); if (!e.repeat) { spaceDown = true; } return; }
    const t = { 1: 'look', 2: 'push', 3: 'split', 4: 'hotspot' }[e.key]; if (t) setTool(t);
    if (e.key === 'g' || e.key === 'G') $('viewBtn').click();
    if (e.key === 'p' || e.key === 'P') $('playBtn').click();
  }
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ' && spaceDown) { spaceDown = false; if (!gesture) { running = !running; updatePlay(); } }
});

/* ---------------- Toast and loader ---------------- */
let toastTimer = 0;
function toast(text, bad) {
  const t = $('toast'); t.textContent = text; t.classList.toggle('bad', !!bad); t.hidden = false; t.style.opacity = 1;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.style.opacity = 0; setTimeout(() => { t.hidden = true; }, 320); }, 3400);
}
function showLoader(text) { $('loaderText').textContent = text; $('loaderBar').classList.remove('det'); $('loaderBar').style.width = ''; $('loader').hidden = false; }
function hideLoader() { $('loader').hidden = true; }

/* ---------------- Tour ---------------- */
const TOUR = [
  { title: 'This is Earth, in plates', text: 'Its shell is broken into rigid plates that drift a few centimetres a year. Here a second is about ten million years. The coloured lines are plate edges; the arrows show where each plate is heading.' },
  { title: 'Push a plate', text: 'Pick Push, then drag on a plate the way you want it to go. Try driving Africa north into Europe and watch the Alps grow.', target: () => '[data-tool="push"]', wait: 'push', onShow: () => setTool('push') },
  { title: 'Split a continent', text: 'Pick Split and draw a line right across a continent. The halves pull apart and the sea floods into a new ocean, the way the Atlantic began.', target: () => '[data-tool="split"]', wait: 'split', onShow: () => setTool('split') },
  { title: 'Hotspots', text: 'Pick Hotspot and tap the sea. A plume of hot mantle builds a volcano on whatever drifts over it, and leaves a chain of islands behind, like Hawaii.', target: () => '[data-tool="hotspot"]', wait: 'hotspot', onShow: () => setTool('hotspot') },
  { title: 'History, puzzles, and why', text: 'The menu has Earth’s real story from Pangaea to the next supercontinent, a new puzzle every day, and a short guide to how plates move.', target: () => '#menuBtn', onShow: () => setTool('look') },
];
let tourAt = -1;
function maybeStartTour() { if (!store.get('cd-tour', null)) setTimeout(startTour, 600); }
function startTour() { tourAt = 0; showTourStep(); }
function endTour() { tourAt = -1; $('tour').hidden = true; $('tourRing').hidden = true; store.set('cd-tour', 'seen'); }
function showTourStep() {
  const s = TOUR[tourAt]; if (!s) { endTour(); return; }
  if (s.onShow) s.onShow();
  $('tour').hidden = false;
  $('tourTitle').textContent = s.title; $('tourText').textContent = s.text;
  $('tourStep').textContent = `${tourAt + 1} of ${TOUR.length}`;
  $('tourNext').textContent = tourAt === TOUR.length - 1 ? 'Done' : s.wait ? 'Skip this step' : 'Next';
  placeRing(s);
}
function placeRing(s) {
  const el = s && s.target ? document.querySelector(s.target()) : null, r = el && el.getBoundingClientRect();
  const ring = $('tourRing');
  if (!r || !r.width) { ring.hidden = true; return; }
  ring.hidden = false;
  Object.assign(ring.style, { left: `${r.left - 5}px`, top: `${r.top - 5}px`, width: `${r.width + 10}px`, height: `${r.height + 10}px` });
}
function tourDid(what) { if (tourAt < 0 || TOUR[tourAt].wait !== what) return; tourAt++; setTimeout(showTourStep, 900); }
$('tourNext').addEventListener('click', () => { tourAt++; showTourStep(); });
$('tourSkip').addEventListener('click', endTour);
window.addEventListener('resize', () => { if (tourAt >= 0) placeRing(TOUR[tourAt]); });

/* ---------------- Main loop ---------------- */
// Time runs at a set pace (Myr per second of real time, times the speed). Each
// request covers the time since the last one, in chunks of at most CHUNK Myr;
// the model splits a chunk further if a plate would cross more than a cell.
// When the model can't keep up, the frame rate drops, not the pace.
let lastRun = 0;
function frame(now) {
  if (snap && !pending && running) {
    const hist = snap.mode === 'history';
    const rate = (hist ? 24 : 15) * SPEEDS[speedIdx], chunk = hist ? 0.8 : 0.5;
    const el = lastRun ? Math.min(0.25, (now - lastRun) / 1000) : 1 / 60;
    const myr = rate * el, steps = Math.max(1, Math.ceil(myr / chunk - 1e-9));
    lastRun = now; pending = true;
    worker.postMessage({ type: 'run', steps, dt: myr / steps });
  } else if (!running) lastRun = 0;
  draw(now);
  requestAnimationFrame(frame);
}

/* ---------------- Start ---------------- */
resize();
watchBar();
setView(settings.view || (CW < CH ? 'globe' : 'map'));
if (view.mode === 'globe') { view.glon = 20; view.glat = 15; }
updateSpeed(); updatePlay(); setTool('look');
setHint('Pick <b>Push</b> and drag a plate to set it moving. Menu has history and today’s puzzle.');
const qs = new URLSearchParams(location.search);
loadScene(['history', 'daily', 'pangaea', 'random', 'earth'].includes(qs.get('scene')) ? qs.get('scene') : 'earth');
requestAnimationFrame(frame);
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
// for poking at from the console
window.__cd = { get snap() { return snap; }, view, worker, settings };
})();
