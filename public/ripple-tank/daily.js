/* Ripple Tank — the daily puzzle and the streak.

   One puzzle a day, the same for everybody, dealt from the date (UTC) with a
   seeded generator, so a link with ?daily opens the same tank on every phone.
   The kinds take turns:

     quiet   — Quiet spot: one source is running. Add a second, coherent one so
               the marked point goes still (destructive interference).
     slits   — Through the slits: plane waves hit a double slit. Tune the
               frequency and the slit spacing so the green mark sits on a bright
               fringe and the red one on a dark fringe.
     harbour — Calm harbour: a storm is making waves. Build breakwaters so the
               boat's mooring goes calm.

   The test is always measured in the running simulation (time-averaged wave
   energy at the marks), never worked out on paper, so any genuine solution
   counts. The paper sums below only place the marks so that a solution is
   known to exist. Fewer moves is better; every placement, drag or slider
   change is a move. */

const RT_DAILY_FIRST = '2026-12-02';
const RT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const RT_KINDS = ['quiet', 'slits', 'harbour'];
const RT_SLIT_SEPS = [30, 36, 42, 48, 54, 60, 66, 72, 78, 84, 90, 96];   // cells (×0.75 mm)
const RT_SLIT_FREQS = [];
for (let f = 6; f <= 16.001; f += 0.5) RT_SLIT_FREQS.push(Math.round(f * 2) / 2);

function rtHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
// Mulberry32, as in Pocket Universe.
function rtRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rtDayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const rtDayNum = (key) => Math.floor(Date.parse(key + 'T00:00:00Z') / 86400000);
const rtKeyOf = (n) => new Date(n * 86400000).toISOString().slice(0, 10);

/** Path difference from the two slit centres to (x, y), in cells. */
function rtSlitDelta(p, d, x, y) {
  const a = Math.hypot(x - p.barrierX, y - (p.slitY - d / 2));
  const b = Math.hypot(x - p.barrierX, y - (p.slitY + d / 2));
  return Math.abs(a - b);
}
/** On paper: does spacing d at frequency f light L and darken D? */
function rtSlitWorks(p, d, f, tol = 0.12) {
  const lam = rtLambdaCells(f);
  const mL = rtSlitDelta(p, d, p.lit.x, p.lit.y) / lam;
  const mD = rtSlitDelta(p, d, p.dark.x, p.dark.y) / lam;
  return Math.abs(mL - Math.round(mL)) < tol && Math.abs(mD - Math.round(mD - 0.5) - 0.5) < tol;
}

function rtPuzzle(day) {
  const r = rtRng(rtHash(`ripple-tank ${day}`));
  const rand = (a, b) => a + (b - a) * r();
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const kind = RT_KINDS[((rtDayNum(day) % 3) + 3) % 3];
  const p = { day, kind, id: 'daily-' + day };

  if (kind === 'quiet') {
    const f = pick([6, 7, 8, 9, 10]);
    let s, m;
    for (let tries = 0; tries < 200; tries++) {
      s = { x: rand(60, 170), y: rand(60, 260) };
      m = { x: rand(230, 420), y: rand(55, 265) };
      const dist = Math.hypot(m.x - s.x, m.y - s.y);
      if (dist > 150 && dist < 270) break;
    }
    Object.assign(p, {
      title: 'Quiet spot', limit: 4, f,
      goal: 'One source is making waves. Add a second source so the water at the ringed mark goes still. You can drag it and change its phase.',
      sources: [{ kind: 'point', x: Math.round(s.x), y: Math.round(s.y), f, phase: 0, amp: 1, locked: true }],
      mark: { x: Math.round(m.x), y: Math.round(m.y) },
      tools: ['move', 'source'], maxAdded: 1,
      newSource: { f, amp: 1, phase: 0, lock: ['f', 'amp'] },
      threshold: 0.1,
    });
  } else if (kind === 'slits') {
    // Pick the hidden answer first, then put the marks where it works.
    for (let tries = 0; tries < 500; tries++) {
      const barrierX = Math.round(rand(130, 175));
      const slitY = Math.round(rand(140, 180));
      const screenX = Math.round(barrierX + rand(210, 270));
      const d = pick(RT_SLIT_SEPS.slice(3)), f = pick(RT_SLIT_FREQS.filter(v => v >= 8 && v <= 14));
      const lam = rtLambdaCells(f);
      const q = { barrierX, slitY };
      const yAt = (target, side) => {     // y on the screen line where Δ = target cells
        let lo = 0, hi = 300;
        for (let i = 0; i < 50; i++) {
          const mid = (lo + hi) / 2;
          if (rtSlitDelta(q, d, screenX, slitY + side * mid) < target) lo = mid; else hi = mid;
        }
        const y = slitY + side * (lo + hi) / 2;
        return rtSlitDelta(q, d, screenX, y) > target - 0.01 ? y : null;
      };
      const side = r() < 0.5 ? -1 : 1;
      const mLit = r() < 0.6 ? 1 : 2, mDark = r() < 0.5 ? 0 : 1;
      const darkSide = r() < 0.5 ? side : -side;
      const yL = yAt(mLit * lam, side), yD = yAt((mDark + 0.5) * lam, darkSide);
      if (yL === null || yD === null || yL < 30 || yL > 290 || yD < 30 || yD > 290 || Math.abs(yL - yD) < 24) continue;
      Object.assign(p, { barrierX, slitY, screenX, lit: { x: screenX, y: Math.round(yL) }, dark: { x: screenX, y: Math.round(yD) } });
      if (!rtSlitWorks(p, d, f, 0.06)) continue;
      // Start from settings that do not work, a few clicks away.
      let d0, f0, ok = false;
      for (let k = 0; k < 100 && !ok; k++) {
        d0 = pick(RT_SLIT_SEPS); f0 = pick(RT_SLIT_FREQS.filter(v => v >= 7 && v <= 15));
        ok = (d0 !== d || f0 !== f) && !rtSlitWorks(p, d0, f0, 0.3);
      }
      if (!ok) continue;
      Object.assign(p, {
        title: 'Through the slits', limit: 5, answer: { d, f },
        goal: 'Plane waves pass through two slits. Tune the waves’ frequency and the slits’ spacing (tap them) so the green mark sits on a bright fringe and the red mark on a dark one.',
        sources: [{ kind: 'line', x: 26, y: 160, f: f0, phase: 0, amp: 1, locked: true, edit: ['f'], fSteps: RT_SLIT_FREQS }],
        barriers: [{ x: barrierX, yc: slitY, slits: 2, width: 10, sep: d0, locked: true, edit: ['sep'], seps: RT_SLIT_SEPS }],
        tools: ['move'], maxAdded: 0,
      });
      break;
    }
  } else {
    const f = pick([6, 6.5, 7, 7.5, 8]);
    const sx = rand(20, 70), sy = rand(40, 280);
    let bx, by;
    for (let tries = 0; tries < 100; tries++) {
      bx = rand(290, 410); by = rand(70, 250);
      if (Math.hypot(bx - sx, by - sy) > 250) break;
    }
    Object.assign(p, {
      title: 'Calm harbour', limit: 3, f,
      goal: 'A storm is sending waves across the tank. Draw breakwaters (each up to 8 cm long, not touching the boat’s circle) so the water at the boat goes calm.',
      sources: [{ kind: 'point', x: Math.round(sx), y: Math.round(sy), f, phase: 0, amp: 1.4, locked: true }],
      boat: { x: Math.round(bx), y: Math.round(by), r: 18 },
      tools: ['move', 'wall', 'erase'], maxAdded: 3, maxWall: 107,
      threshold: 0.1,
    });
  }
  return p;
}

/* ---------- Streak history (rt-daily) ---------- */
function rtReadHistory() {
  try { const h = JSON.parse(localStorage.getItem('rt-daily') || '{}'); return h && typeof h === 'object' && !Array.isArray(h) ? h : {}; } catch (e) { return {}; }
}
function rtRememberSolve(day, moves, late) {
  const h = rtReadHistory();
  const old = h[day];
  if (old && !old.late && old.moves <= moves) return;
  h[day] = { moves, ...(late && !(old && !old.late) ? { late: true } : {}) };
  const keys = Object.keys(h).sort();
  while (keys.length > 400) delete h[keys.shift()];
  try { localStorage.setItem('rt-daily', JSON.stringify(h)); } catch (e) {}
}
function rtStats() {
  const h = rtReadHistory();
  const onTime = Object.keys(h).filter(k => !h[k].late && RT_DATE_RE.test(k)).map(rtDayNum).sort((a, b) => a - b);
  let best = 0, run = 0, prev = null;
  for (const n of onTime) { run = prev !== null && n === prev + 1 ? run + 1 : 1; best = Math.max(best, run); prev = n; }
  const today = rtDayNum(rtDayKey());
  const set = new Set(onTime);
  let streak = 0;
  for (let n = set.has(today) ? today : today - 1; set.has(n); n--) streak++;
  const all = Object.values(h);
  return { streak, best, solved: all.length, average: all.length ? all.reduce((t, x) => t + (x.moves || 0), 0) / all.length : 0, today: h[rtDayKey()] || null };
}
