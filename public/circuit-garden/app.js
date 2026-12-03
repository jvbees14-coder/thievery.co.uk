/* Circuit Garden — the game: board, tools, drawing, levels, daily and sandbox. */
(() => {
  'use strict';
  const CG = window.CG, LEVELS = window.CG_LEVELS, DAILY = window.CG_DAILY;
  const $ = (id) => document.getElementById(id);
  const cv = $('cg-cv'), ctx = cv.getContext('2d');
  const side = $('cg-side'), toolsEl = $('cg-tools'), valuesEl = $('cg-values');
  const tipEl = $('cg-tip'), toastEl = $('cg-toast'), inspEl = $('cg-insp');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- storage (every key starts cg-) ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem('cg-' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('cg-' + k, JSON.stringify(v)); } catch { /* private mode: play on without saving */ } },
  };

  /* ---------- tools ---------- */
  const ICON = {
    probe: '<path d="M10 14V5.5a2 2 0 0 1 4 0V12m0-1.5a2 2 0 0 1 4 0V13m0-1a2 2 0 0 1 4 0v5a8 8 0 0 1-8 8h-1a8 8 0 0 1-6.3-3.1L4 18.5a2 2 0 0 1 3.1-2.5L10 19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" transform="translate(1 0) scale(.92)"/>',
    wire: '<path d="M4 22c4 0 4-10 8-10s4 10 8 10 4-16 6-16" fill="none" stroke="#e2a75b" stroke-width="2.6" stroke-linecap="round"/><circle cx="4" cy="22" r="2.2" fill="#e2a75b"/><circle cx="26" cy="6" r="2.2" fill="#e2a75b"/>',
    res: '<path d="M2 15h5m16 0h5" stroke="#e2a75b" stroke-width="2.2"/><rect x="7" y="10" width="16" height="10" rx="4" fill="#d8bf8c"/><path d="M11 10v10M14 10v10M17 10v10" stroke-width="2" stroke="#c0392b"/><path d="M20.5 10v10" stroke="#c9a13b" stroke-width="2"/>',
    led: '<path d="M15 28V18" stroke="#57c46f" stroke-width="2.2"/><g fill="#ff5d52"><ellipse cx="15" cy="6.5" rx="3.3" ry="4.6"/><ellipse cx="15" cy="6.5" rx="3.3" ry="4.6" transform="rotate(72 15 11)"/><ellipse cx="15" cy="6.5" rx="3.3" ry="4.6" transform="rotate(144 15 11)"/><ellipse cx="15" cy="6.5" rx="3.3" ry="4.6" transform="rotate(216 15 11)"/><ellipse cx="15" cy="6.5" rx="3.3" ry="4.6" transform="rotate(288 15 11)"/></g><circle cx="15" cy="11" r="2.8" fill="#ffd166"/>',
    bat: '<rect x="3" y="9" width="21" height="12" rx="2.5" fill="#2b3139" stroke="#7d8a96" stroke-width="1.4"/><rect x="16" y="9" width="8" height="12" fill="#d9a441"/><rect x="24" y="12" width="3" height="6" rx="1" fill="#c8ccd0"/><path d="M8 15h5M10.5 12.5v5" stroke="#fff" stroke-width="1.6"/>',
    sw: '<path d="M2 20h6m14 0h6" stroke="#e2a75b" stroke-width="2.2"/><circle cx="8" cy="20" r="2.2" fill="#cfe8d6"/><circle cx="22" cy="20" r="2.2" fill="#cfe8d6"/><path d="M8 20l13-8" stroke="#cfe8d6" stroke-width="2.4" stroke-linecap="round"/>',
    pot: '<path d="M2 17h5m16 0h5" stroke="#e2a75b" stroke-width="2.2"/><rect x="7" y="12" width="16" height="10" rx="4" fill="#7fb0c9"/><path d="M8 26L23 7" stroke="#fff" stroke-width="1.8"/><path d="M23 7l-5 1.5 3.3 2.7z" fill="#fff"/>',
    cap: '<path d="M2 15h10.5m5 0H28" stroke="#e2a75b" stroke-width="2.2"/><path d="M12.5 6v18M17.5 6v18" stroke="#cfd8dc" stroke-width="2.6"/><rect x="13" y="7" width="4" height="16" fill="#78c8ff" opacity=".45"/>',
    erase: '<path d="M6 20l9-11a2 2 0 0 1 2.8-.3l5 4.2a2 2 0 0 1 .3 2.8L17 23H9.6z" fill="#e88" stroke="#fbb" stroke-width="1.2"/><path d="M9 23h16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    undo: '<path d="M10 9L5 14l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 14h12a6 6 0 0 1 0 12h-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  };
  const TOOL_NAME = { probe: 'Touch', wire: 'Wire', res: 'Resistor', led: 'LED', bat: 'Battery', sw: 'Switch', pot: 'Dial', cap: 'Capacitor', erase: 'Erase' };
  const PART_KINDS = ['res', 'led', 'bat', 'sw', 'pot', 'cap'];
  const SANDBOX_KEYS = {
    res: [10, 47, 100, 220, 330, 470, 680, 1000, 2200, 4700, 10000].map((v) => 'res:' + v),
    led: ['red', 'yellow', 'green', 'blue'].map((c) => 'led:' + c),
    bat: [1.5, 3, 4.5, 6, 9, 12].map((v) => 'bat:' + v),
    sw: ['sw'],
    pot: [1000, 2000, 10000].map((v) => 'pot:' + v),
    cap: [0.0001, 0.00047, 0.001, 0.0022, 0.0047].map((v) => 'cap:' + v),
  };
  const kindOf = (key) => key.split(':')[0];
  function keyLabel(key) {
    const [k, v] = key.split(':');
    if (k === 'res') return CG.fmtOhms(+v);
    if (k === 'bat') return v + ' V';
    if (k === 'led') return v[0].toUpperCase() + v.slice(1);
    if (k === 'cap') return CG.fmtFarads(+v);
    if (k === 'pot') return CG.fmtOhms(+v) + ' dial';
    return 'Switch';
  }
  function makePart(key) {
    const [k, v] = key.split(':');
    if (k === 'res') return { k, v: +v };
    if (k === 'bat') return { k, v: +v };
    if (k === 'led') return { k, color: v };
    if (k === 'cap') return { k, v: +v, vc: 0 };
    if (k === 'pot') return { k, max: +v, pos: 0.5 };
    return { k: 'sw', on: false };
  }

  /* ---------- state ---------- */
  const G = {
    mode: 'levels', levelIdx: 0, level: null, day: null, puzzle: null,
    W: 5, H: 4, parts: [], points: {}, edges: new Map(),
    tool: 'wire', val: store.get('val', {}),
    sim: null, res: null, hasCaps: false, dirty: true,
    phase: new Map(), history: [], uid: 1,
    check: null, solved: false, insp: null, hover: null,
    particles: [], shortT: 0, shortWarned: 0, s: 60, ox: 0, oy: 0,
  };

  const serial = (p) => {
    const o = { k: p.k, a: p.a, b: p.b };
    for (const f of ['v', 'color', 'on', 'pos', 'max', 'id', 'locked', 'vc']) if (p[f] !== undefined) o[f] = p[f];
    return o;
  };
  const tag = (p) => { p.uid = G.uid++; return p; };

  function reindex() {
    G.edges.clear();
    for (const p of G.parts) G.edges.set(CG.edgeKey(p.a, p.b), p);
  }

  function afterChange(save = true) {
    reindex();
    G.sim = new CG.Sim(G.parts);
    G.hasCaps = G.sim.hasCaps();
    G.dirty = true;
    G.res = null;
    if (save) saveBoard();
    scheduleCheck();
    renderTools();
  }

  function pushHistory() {
    G.history.push(JSON.stringify(G.parts.map(serial)));
    if (G.history.length > 150) G.history.shift();
  }
  function undo() {
    const h = G.history.pop();
    if (!h) { toast('Nothing to undo'); return; }
    G.parts = JSON.parse(h).map(tag);
    closeInsp();
    afterChange();
  }

  /* ---------- inventory ---------- */
  function keysFor(kind) {
    if (G.mode === 'sandbox') return SANDBOX_KEYS[kind] || [];
    if (G.mode === 'daily') return kind === 'res' ? G.puzzle.values.map((v) => 'res:' + v) : [];
    return Object.keys(G.level.inv).filter((k) => kindOf(k) === kind);
  }
  const placed = () => G.parts.filter((p) => !p.locked && p.k !== 'wire');
  function remaining(key) {
    if (G.mode === 'sandbox') return Infinity;
    if (G.mode === 'daily') return G.puzzle.budget - placed().length;
    return (G.level.inv[key] || 0) - placed().filter((p) => CG.partKey(p) === key).length;
  }
  function toolList() {
    if (G.mode === 'sandbox') return ['probe', 'wire', ...PART_KINDS, 'erase'];
    if (G.mode === 'daily') return ['probe', 'wire', 'res', 'erase'];
    return ['probe', 'wire', ...PART_KINDS.filter((k) => keysFor(k).length), 'erase'];
  }

  /* ---------- boards for each mode ---------- */
  function saveBoard() {
    const mine = G.parts.filter((p) => !p.locked).map(serial);
    if (G.mode === 'levels') {
      store.set('lv-' + G.level.id, { parts: mine, sw: G.parts.filter((p) => p.locked && p.k === 'sw').map((p) => p.on) });
    } else if (G.mode === 'daily') {
      store.set('day-' + G.day, mine);
    } else {
      store.set('sandbox', { W: G.W, H: G.H, parts: G.parts.map(serial) });
    }
  }

  function loadParts(W, H, fixed, mine, points) {
    G.W = W; G.H = H; G.points = points || {};
    const taken = new Set(fixed.map((p) => CG.edgeKey(p.a, p.b)));
    const ok = (p) => p.a[0] >= 0 && p.b[0] >= 0 && p.a[1] >= 0 && p.b[1] >= 0 && p.a[0] < W && p.b[0] < W && p.a[1] < H && p.b[1] < H;
    const own = [];
    for (const p of mine || []) {
      const k = CG.edgeKey(p.a, p.b);
      if (!ok(p) || taken.has(k)) continue;
      taken.add(k);
      own.push({ ...p, locked: false });
    }
    G.parts = [...fixed.map((p) => ({ ...p })), ...own].map(tag);
    G.history = [];
    G.solved = false;
    G.quiet = true;           // the first check after loading a board does not celebrate
    G.check = null;
    G.particles = [];
    closeInsp();
    afterChange(false);
  }

  function openLevel(i) {
    G.mode = 'levels';
    G.levelIdx = Math.max(0, Math.min(LEVELS.length - 1, i));
    G.level = LEVELS[G.levelIdx];
    store.set('level', G.levelIdx);
    const b = CG.levelBoard(G.level);
    const saved = store.get('lv-' + G.level.id, null);
    const fixed = b.fixed.map((p) => ({ ...p }));
    if (saved && saved.sw) fixed.filter((p) => p.k === 'sw').forEach((p, k) => { if (k < saved.sw.length) p.on = !!saved.sw[k]; });
    loadParts(b.W, b.H, fixed, saved ? saved.parts : b.start, b.points);
    pickTool(toolList().includes(G.tool) ? G.tool : 'wire');
    setHash('level-' + (G.levelIdx + 1));
    renderMode();
  }

  function openDaily(day) {
    G.mode = 'daily';
    G.day = day || DAILY.dayKey();
    G.puzzle = DAILY.dailyPuzzle(G.day);
    const P = G.puzzle;
    const mine = (store.get('day-' + G.day, []) || []).map((p) => ({ ...p }));
    loadParts(P.W, P.H, P.fixed.map((p) => ({ ...p, locked: true })), mine, {});
    if (!keysFor('res').includes(G.val.res)) G.val.res = keysFor('res')[1];
    pickTool(toolList().includes(G.tool) ? G.tool : 'wire');
    setHash(day ? 'daily-' + day : 'daily');
    renderMode();
  }

  function exampleSandbox() {
    const key = {
      V: { k: 'bat', v: 9, dir: 'u' }, S: { k: 'sw', on: true, id: 'S' }, r: { k: 'res', v: 470 }, k: { k: 'res', v: 1000 },
      X: { k: 'led', color: 'red', dir: 'd', id: 'A' }, Y: { k: 'led', color: 'green', dir: 'd', id: 'B' }, c: { k: 'cap', v: 0.0022 },
    };
    return CG.parseBoard([
      '. . . . . . . . . .',
      '                   ',
      '. .-.S.-.-.-.-.-. .',
      '  |     r     k    ',
      '. . . . . . .-. . .',
      '  V     X   c Y    ',
      '. . . . . . . . . .',
      '  |     |   | |    ',
      '. .-.-.-.-.-.-. . .',
    ], key).parts;
  }
  function openSandbox() {
    G.mode = 'sandbox';
    const saved = store.get('sandbox', null);
    if (saved && saved.parts) loadParts(saved.W, saved.H, [], saved.parts, {});
    else {
      const portrait = innerHeight > innerWidth * 1.1;
      const parts = exampleSandbox();
      loadParts(portrait ? 9 : 11, portrait ? 11 : 7, [], parts, {});
    }
    pickTool(G.tool);
    setHash('sandbox');
    renderMode();
  }

  function setHash(h) { try { history.replaceState(null, '', '#' + h); } catch { /* file: */ } }

  /* ---------- goals ---------- */
  let checkTimer = 0;
  function scheduleCheck() {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(runCheck, 90);
  }
  function runCheck() {
    if (G.quiet) {
      G.quiet = false;
      G.check = G.mode === 'levels' ? CG.checkGoals(G.level, G.parts, G.points, placed().length)
        : G.mode === 'daily' ? DAILY.verifyDaily(G.day, { parts: DAILY.encode(G.parts) }) : null;
      G.solved = !!(G.check && (G.check.solved || (G.mode === 'levels' && G.check.ok)));
      renderSide();
      return;
    }
    if (G.mode === 'levels') {
      G.check = CG.checkGoals(G.level, G.parts, G.points, placed().length);
      renderSide();
      if (G.check.ok && !G.solved) {
        G.solved = true;
        const done = store.get('done', {});
        const first = !done[G.level.id];
        done[G.level.id] = placed().length;
        store.set('done', done);
        celebrate();
        setTimeout(() => showLevelWin(first), reduceMotion ? 50 : 700);
      } else if (!G.check.ok) G.solved = false;
    } else if (G.mode === 'daily') {
      G.check = DAILY.verifyDaily(G.day, { parts: DAILY.encode(G.parts) });
      renderSide();
      if (G.check.solved && !G.solved) {
        G.solved = true;
        const log = store.get('daily-log', {});
        const prev = log[G.day];
        const better = prev == null || G.check.parts < prev;
        if (better) { log[G.day] = G.check.parts; store.set('daily-log', log); store.set('daily-best-' + G.day, DAILY.encode(G.parts)); }
        celebrate();
        if (better) setTimeout(showDailyWin, reduceMotion ? 50 : 700);
        renderSide();
      } else if (!G.check.solved) G.solved = false;
    } else renderSide();
  }

  const pct = (b) => Math.round(b * 100) + '%';
  function ledSwatch(id) {
    const p = G.parts.find((q) => q.k === 'led' && q.id === id);
    const c = p ? CG.LED_COLORS[p.color] : null;
    return c ? `<span class="cg-swatch" style="color:${c.hex};background:${c.hex}"></span>` : '';
  }
  function caseText(set) {
    if (!set) return '';
    const bits = Object.keys(set).map((k) => `${k} ${set[k] ? 'closed' : 'open'}`);
    return bits.length ? bits.join(', ') + ': ' : '';
  }
  function goalRow(r) {
    let what, now;
    if (r.kind === 'led') {
      if (r.hi <= 0.02) what = `${ledSwatch(r.id)}${r.id} dark`;
      else if (r.hi >= 1.2) what = `${ledSwatch(r.id)}${r.id} at least ${pct(r.lo)}`;
      else what = `${ledSwatch(r.id)}${r.id} ${pct(r.lo)}–${pct(r.hi)}`;
      now = r.burnt ? `${r.burnt} burns!` : pct(r.value);
      what = caseText(r.set) + what;
    } else if (r.kind === 'volt') {
      what = caseText(r.set) + (r.lo <= 0 ? `P under ${r.hi} V` : `P at ${r.lo}–${r.hi} V`);
      now = r.burnt ? `${r.burnt} burns!` : isNaN(r.value) ? 'not wired' : CG.fmtVolts(r.value);
    } else if (r.kind === 'hold') {
      what = `${ledSwatch(r.id)}${r.id} still ≥ ${pct(r.goal.min)} ${r.goal.after} s after ${r.goal.sw} opens`;
      now = r.burnt ? 'burns!' : pct(r.value);
    } else if (r.kind === 'delay') {
      what = `${ledSwatch(r.id)}${r.id} still dark ${r.goal.at} s after ${r.goal.sw} closes`;
      now = r.burnt ? 'burns!' : pct(r.value);
    } else if (r.kind === 'parts') {
      what = `Use at most ${r.hi} parts`;
      now = `${r.value} used`;
    }
    return `<li class="${r.ok ? 'cg-ok' : r.burnt ? 'cg-burn' : ''}"><span class="cg-tick">${r.ok ? '✓' : r.burnt ? '!' : ''}</span><span>${what}</span><span class="cg-now">${now}</span></li>`;
  }

  /* ---------- side panel ---------- */
  function renderMode() {
    for (const b of document.querySelectorAll('.cg-modes button')) b.setAttribute('aria-pressed', String(b.dataset.mode === G.mode));
    renderSide();
    renderTools();
  }

  function streakInfo() {
    const log = store.get('daily-log', {});
    const prev = (d) => new Date(Date.parse(d + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
    const today = DAILY.dayKey();
    let d = log[today] != null ? today : prev(today), n = 0;
    while (log[d] != null) { n++; d = prev(d); }
    let best = store.get('best-streak', 0);
    if (n > best) { best = n; store.set('best-streak', n); }
    return { streak: n, best, log };
  }

  function renderSide() {
    let h = '';
    if (G.mode === 'levels') {
      const L = G.level, done = store.get('done', {});
      h += `<div class="cg-head"><span class="cg-num">${G.levelIdx + 1} / ${LEVELS.length}</span><h1>${L.title}</h1></div>`;
      h += `<p class="cg-learn">${L.learn}</p>`;
      h += `<div class="cg-hint">${L.hint}</div>`;
      if (G.check) h += `<ul class="cg-goals">${G.check.rows.map(goalRow).join('')}</ul>`;
      h += `<div class="cg-row"><button class="cg-btn" data-act="levels">All levels</button><button class="cg-btn" data-act="reset">Start over</button>`;
      if (G.levelIdx < LEVELS.length - 1) h += `<button class="cg-btn${G.check && G.check.ok ? ' cg-primary' : ''}" data-act="next" ${done[L.id] != null || (G.check && G.check.ok) ? '' : 'disabled'}>Next →</button>`;
      h += `</div>`;
    } else if (G.mode === 'daily') {
      const P = G.puzzle, c = G.check, st = streakInfo();
      const date = new Date(G.day + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
      h += `<div class="cg-head"><span class="cg-num">Daily · ${date}</span><h1>Today’s garden</h1></div>`;
      h += `<p class="cg-learn">Make every light glow at its target brightness from the ${P.volts} V battery. Wire is free; score is the fewest resistors. Par is ${P.par}.</p>`;
      if (c && c.ok) {
        h += `<ul class="cg-goals">` + P.leds.map((L, i) => {
          const g = c.leds[i];
          return `<li class="${g.ok ? 'cg-ok' : g.burnt ? 'cg-burn' : ''}"><span class="cg-tick">${g.ok ? '✓' : g.burnt ? '!' : ''}</span><span>${ledSwatch(L.id)}${L.id} ${L.lo}–${L.hi}%</span><span class="cg-now">${g.burnt ? 'burns!' : Math.round(g.pct) + '%'}</span></li>`;
        }).join('') + `</ul>`;
      }
      const used = placed().length;
      h += `<p class="cg-stat">Resistors <b>${used}</b> of ${P.budget} · par <b>${P.par}</b>${st.log[G.day] != null ? ` · your best today <b>${st.log[G.day]}</b>` : ''}</p>`;
      h += `<p class="cg-stat">Streak <b>${st.streak}</b> day${st.streak === 1 ? '' : 's'}${st.best > 1 ? ` · longest ${st.best}` : ''}</p>`;
      h += `<div class="cg-row"><button class="cg-btn" data-act="reset">Start over</button>${st.log[G.day] != null ? '<button class="cg-btn cg-primary" data-act="share">Share</button>' : ''}</div>`;
    } else {
      const r = G.res;
      let amps = 0, watts = 0;
      if (r) G.parts.forEach((p, i) => { if (p.k === 'bat') { amps += Math.max(0, r.I[i]); watts += r.I[i] * (p.v - CG.BAT_R * r.I[i]); } });
      h += `<div class="cg-head"><h1>Sandbox</h1></div>`;
      h += `<p class="cg-learn">Everything, as much as you like. Flip the switch and watch the capacitor keep the green light going. Try an LED with no resistor, or a wire across a battery.</p>`;
      h += `<p class="cg-stat">Drawing <b>${CG.fmtAmps(amps)}</b> from the batteries, <b>${watts < 1 ? (watts * 1000).toFixed(0) + ' mW' : watts.toFixed(2) + ' W'}</b></p>`;
      h += `<div class="cg-row"><button class="cg-btn" data-act="clear">Clear board</button><button class="cg-btn" data-act="example">Example</button><button class="cg-btn" data-act="size">Board size</button></div>`;
    }
    side.innerHTML = h;
  }

  side.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'levels') showLevels();
    else if (act === 'next') openLevel(G.levelIdx + 1);
    else if (act === 'reset') {
      pushHistory();
      if (G.mode === 'levels') { store.set('lv-' + G.level.id, null); openLevel(G.levelIdx); }
      else { store.set('day-' + G.day, []); openDaily(G.day === DAILY.dayKey() ? null : G.day); }
    } else if (act === 'share') showDailyWin();
    else if (act === 'clear') { pushHistory(); G.parts = []; closeInsp(); afterChange(); }
    else if (act === 'example') { pushHistory(); G.parts = exampleSandbox().map(tag); closeInsp(); afterChange(); }
    else if (act === 'size') {
      pushHistory();
      const sizes = [[8, 6], [10, 8], [13, 8], [10, 11], [16, 10]];
      const i = (sizes.findIndex(([w, h]) => w === G.W && h === G.H) + 1) % sizes.length;
      const [W, H] = sizes[i];
      const keep = G.parts.filter((p) => Math.max(p.a[0], p.b[0]) < W && Math.max(p.a[1], p.b[1]) < H);
      G.W = W; G.H = H; G.parts = keep;
      afterChange();
      toast(`Board ${W} × ${H}`);
    }
  });

  /* ---------- toolbar ---------- */
  function pickTool(t) {
    G.tool = t;
    if (PART_KINDS.includes(t)) {
      const keys = keysFor(t);
      if (!keys.includes(G.val[t])) G.val[t] = keys.find((k) => remaining(k) > 0) || keys[0];
    }
    renderTools();
  }
  function renderTools() {
    const list = toolList();
    if (!list.includes(G.tool)) G.tool = list.includes('wire') ? 'wire' : list[0];
    let h = '';
    for (const t of list) {
      let badge = '';
      if (PART_KINDS.includes(t) && G.mode !== 'sandbox') {
        const n = G.mode === 'daily' ? remaining('res') : keysFor(t).reduce((s, k) => s + Math.max(0, remaining(k)), 0);
        badge = `<span class="cg-badge${n <= 0 ? ' cg-zero' : ''}">${n}</span>`;
      }
      h += `<button class="cg-tool" data-tool="${t}" aria-pressed="${G.tool === t}" title="${TOOL_NAME[t]}"><svg viewBox="0 0 30 30" aria-hidden="true">${ICON[t]}</svg>${TOOL_NAME[t]}${badge}</button>`;
      if (t === 'erase') h += `<span class="cg-sep"></span><button class="cg-tool" data-tool="undo" title="Undo (Ctrl+Z)"><svg viewBox="0 0 30 30" aria-hidden="true">${ICON.undo}</svg>Undo</button>`;
    }
    toolsEl.innerHTML = h;
    // value chips
    let v = '';
    if (PART_KINDS.includes(G.tool)) {
      for (const k of keysFor(G.tool)) {
        const n = remaining(k);
        const sw = kindOf(k) === 'led' ? `<span class="cg-swatch" style="color:${CG.LED_COLORS[k.split(':')[1]].hex};background:${CG.LED_COLORS[k.split(':')[1]].hex}"></span>` : '';
        const count = G.mode === 'levels' ? `<small>×${Math.max(0, n)}</small>` : '';
        v += `<button class="cg-chip" data-val="${k}" aria-pressed="${G.val[G.tool] === k}"${G.mode === 'levels' && n <= 0 ? ' disabled' : ''}>${sw}${keyLabel(k)}${count}</button>`;
      }
    }
    valuesEl.innerHTML = v;
  }
  toolsEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tool]');
    if (!b) return;
    if (b.dataset.tool === 'undo') { undo(); return; }
    pickTool(b.dataset.tool);
  });
  valuesEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-val]');
    if (!b) return;
    G.val[G.tool] = b.dataset.val;
    store.set('val', G.val);
    renderTools();
  });

  /* ---------- geometry ---------- */
  function layout() {
    const w = cv.clientWidth, h = cv.clientHeight;
    // room round the edge for labels: most on the right (LED readouts), some top and bottom
    const s = Math.min((w - 16) / (G.W - 1 + 1.7), (h - 16) / (G.H - 1 + 1.1), 132);
    G.s = Math.max(18, s);
    G.ox = (w - G.s * (G.W - 1)) / 2 - G.s * 0.2;
    G.oy = (h - G.s * (G.H - 1)) / 2;
  }
  const toS = (g) => [G.ox + g[0] * G.s, G.oy + g[1] * G.s];
  function nearestDot(x, y) {
    const fx = (x - G.ox) / G.s, fy = (y - G.oy) / G.s;
    const gx = Math.round(fx), gy = Math.round(fy);
    if (gx < 0 || gy < 0 || gx >= G.W || gy >= G.H) return null;
    return { g: [gx, gy], d: Math.hypot(fx - gx, fy - gy) };
  }
  function nearestEdge(x, y) {
    const fx = (x - G.ox) / G.s, fy = (y - G.oy) / G.s;
    let best = null;
    const ry = Math.round(fy), cx = Math.floor(fx);
    if (ry >= 0 && ry < G.H && cx >= 0 && cx < G.W - 1) {
      const d = Math.abs(fy - ry) + Math.max(0, Math.abs(fx - cx - 0.5) - 0.32);
      best = { a: [cx, ry], b: [cx + 1, ry], d };
    }
    const rx = Math.round(fx), cy = Math.floor(fy);
    if (rx >= 0 && rx < G.W && cy >= 0 && cy < G.H - 1) {
      const d = Math.abs(fx - rx) + Math.max(0, Math.abs(fy - cy - 0.5) - 0.32);
      if (!best || d < best.d) best = { a: [rx, cy], b: [rx, cy + 1], d };
    }
    if (!best || best.d > 0.36) return null;
    best.key = CG.edgeKey(best.a, best.b);
    best.part = G.edges.get(best.key) || null;
    return best;
  }
  const local = (e) => { layout(); const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  /* ---------- editing ---------- */
  function orient(kind, e) {
    const vertical = e.a[0] === e.b[0];
    if (kind === 'bat') return vertical ? [e.b, e.a] : [e.a, e.b];   // + (b) at the top, or the right
    return [e.a, e.b];                                               // LEDs point down, or right
  }
  function nextLedId() {
    for (const c of 'ABCDEFGHJKLMNPQRSTUVWXYZ') if (!G.parts.some((p) => p.k === 'led' && p.id === c)) return c;
    return undefined;
  }
  function nextSwitchId() {
    for (const c of 'STUVWXYZ') if (!G.parts.some((p) => p.k === 'sw' && p.id === c)) return c;
    return undefined;
  }
  function addPart(key, a, b) {
    const p = tag({ ...makePart(key), a: a.slice(), b: b.slice() });
    if (p.k === 'led' && G.mode === 'sandbox') p.id = nextLedId();
    if (p.k === 'sw' && G.mode === 'sandbox') p.id = nextSwitchId();
    G.parts.push(p);
    return p;
  }
  function removePart(p) {
    const i = G.parts.indexOf(p);
    if (i >= 0) G.parts.splice(i, 1);
    if (G.insp && G.insp.part === p) closeInsp();
  }
  function noneLeft(key) {
    if (G.mode === 'daily') toast(`That’s the whole budget: ${G.puzzle.budget} resistors. Erase one to move it.`);
    else toast(`No ${keyLabel(key)} ${kindOf(key) === 'led' ? 'LEDs' : TOOL_NAME[kindOf(key)].toLowerCase() + 's'} left. Erase one to reuse it.`);
  }
  function plantedMsg() { toast('That part is planted here for good.'); }

  /** A part tool tapped on an edge (or dragged from dot a to dot b). */
  function placeAt(edge, dirA, dirB) {
    const kind = G.tool, key = G.val[kind];
    if (!key) return;
    const ex = edge.part;
    if (ex && ex.locked) {
      if (ex.k === 'led' && ex.burnt) return fixLed(ex);
      if (ex.k === 'sw') return toggleSwitch(ex);
      return plantedMsg();
    }
    let [a, b] = dirA ? [dirA, dirB] : orient(kind, edge);
    if (ex && CG.partKey(ex) === key && !dirA) {
      if (ex.k === 'bat' || ex.k === 'led') {
        pushHistory();
        if (ex.burnt) { ex.burnt = false; toast('New LED fitted.'); }
        else [ex.a, ex.b] = [ex.b, ex.a];
        afterChange();
      } else if (ex.k === 'sw') toggleSwitch(ex);
      else if (ex.k === 'pot' || ex.k === 'cap' || ex.k === 'res') openInsp(ex);
      return;
    }
    const free = remaining(key) + (ex && CG.partKey(ex) === key ? 1 : 0) + (G.mode === 'daily' && ex && ex.k === 'res' ? 1 : 0);
    if (free <= 0) return noneLeft(key);
    pushHistory();
    if (ex) removePart(ex);
    addPart(key, a, b);
    afterChange();
    sparkle(edge.a, edge.b);
  }
  function toggleSwitch(p) {
    pushHistory();
    p.on = !p.on;
    afterChange();
    if (!G.hasCaps) toast(`${p.id ? 'Switch ' + p.id : 'Switch'} ${p.on ? 'closed' : 'open'}`);
  }
  function fixLed(p) {
    pushHistory();
    p.burnt = false;
    afterChange();
    toast('New LED fitted.');
  }

  /* ---------- pointer input ---------- */
  let drag = null;
  cv.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    try { cv.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const p = local(e);
    const dot = nearestDot(p.x, p.y), edge = nearestEdge(p.x, p.y);
    drag = { id: e.pointerId, x0: p.x, y0: p.y, moved: false, dot, edge, touch: e.pointerType !== 'mouse', path: null, historyPushed: false, erased: new Set() };
    if (G.tool === 'wire' && dot && dot.d < 0.42) drag.path = [dot.g];
    if (G.tool === 'erase') eraseAt(p);
    if (G.tool === 'probe' && drag.touch) showTip(p, true);
  });
  cv.addEventListener('pointermove', (e) => {
    const p = local(e);
    if (!drag) {
      if (e.pointerType === 'mouse') { G.hover = p; showTip(p, false); }
      return;
    }
    if (e.pointerId !== drag.id) return;
    if (Math.hypot(p.x - drag.x0, p.y - drag.y0) > G.s * 0.28) drag.moved = true;
    G.hover = p;
    if (G.tool === 'wire' && drag.path) extendWire(p);
    else if (G.tool === 'erase') eraseAt(p);
    else if (G.tool === 'probe' || drag.touch) showTip(p, drag.touch);
    if (!drag.touch && G.tool !== 'probe') showTip(p, false);
  });
  cv.addEventListener('pointerup', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const p = local(e);
    const d = drag;
    drag = null;
    if (d.touch) { hideTip(); G.hover = null; }
    if (G.tool === 'wire') {
      if ((!d.moved || !d.path || d.path.length < 2) && d.edge) tapWire(d.edge);
    } else if (PART_KINDS.includes(G.tool)) {
      const end = nearestDot(p.x, p.y);
      if (d.moved && d.dot && end && d.dot.d < 0.45 && end.d < 0.45 && Math.abs(d.dot.g[0] - end.g[0]) + Math.abs(d.dot.g[1] - end.g[1]) === 1) {
        const key = CG.edgeKey(d.dot.g, end.g);
        placeAt({ a: d.dot.g, b: end.g, key, part: G.edges.get(key) || null }, d.dot.g, end.g);
      } else if (!d.moved && d.edge) placeAt(d.edge);
    } else if (G.tool === 'probe' && !d.moved) {
      if (d.edge && d.edge.part) {
        const q = d.edge.part;
        if (q.k === 'sw') toggleSwitch(q);
        else if (q.k === 'led' && q.burnt) fixLed(q);
        else openInsp(q);
      } else closeInsp();
    }
  });
  cv.addEventListener('pointercancel', () => { drag = null; hideTip(); });
  cv.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !drag) { G.hover = null; hideTip(); } });
  cv.addEventListener('wheel', (e) => {
    const p = local(e);
    const edge = nearestEdge(p.x, p.y);
    if (edge && edge.part && edge.part.k === 'pot') {
      e.preventDefault();
      setPot(edge.part, edge.part.pos - Math.sign(e.deltaY) * 0.02);
    }
  }, { passive: false });

  function extendWire(p) {
    const g = nearestDot(p.x, p.y);
    if (!g || g.d > 0.4) return;
    let last = drag.path[drag.path.length - 1];
    let n = 0;
    while ((last[0] !== g.g[0] || last[1] !== g.g[1]) && n++ < 40) {
      const dx = g.g[0] - last[0], dy = g.g[1] - last[1];
      const step = Math.abs(dx) >= Math.abs(dy) ? [last[0] + Math.sign(dx), last[1]] : [last[0], last[1] + Math.sign(dy)];
      const key = CG.edgeKey(last, step);
      if (!G.edges.has(key)) {
        if (!drag.historyPushed) { pushHistory(); drag.historyPushed = true; }
        const w = tag({ k: 'wire', a: last, b: step });
        G.parts.push(w);
        G.edges.set(key, w);
        afterChange();
      }
      drag.path.push(step);
      last = step;
    }
  }
  function tapWire(edge) {
    const ex = edge.part;
    if (ex && ex.locked) {
      if (ex.k === 'sw') return toggleSwitch(ex);
      if (ex.k === 'led' && ex.burnt) return fixLed(ex);
      return plantedMsg();
    }
    if (ex && ex.k === 'wire') { pushHistory(); removePart(ex); afterChange(); return; }
    if (ex) { toast('There’s a part there already. Erase it first.'); return; }
    pushHistory();
    G.parts.push(tag({ k: 'wire', a: edge.a, b: edge.b }));
    afterChange();
  }
  function eraseAt(p) {
    const edge = nearestEdge(p.x, p.y);
    if (!edge || !edge.part || drag.erased.has(edge.key)) return;
    drag.erased.add(edge.key);
    if (edge.part.locked) { if (!drag.moved) plantedMsg(); return; }
    if (!drag.historyPushed) { pushHistory(); drag.historyPushed = true; }
    removePart(edge.part);
    afterChange();
    puff(edge.a, edge.b, '160,160,160', 5);
  }

  addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if (e.key === 'Escape') { closeInsp(); return; }
    const list = toolList();
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= list.length && !e.ctrlKey && !e.metaKey && !e.altKey) pickTool(list[n - 1]);
  });

  /* ---------- tooltips and the inspector ---------- */
  function partSummary(p, i) {
    const r = G.res;
    const I = r ? r.I[i] : 0, V = r ? r.V[i] : 0;
    const A = CG.fmtAmps(Math.abs(I));
    switch (p.k) {
      case 'wire': return `<b>${CG.fmtVolts(volts(p.a))}</b> · ${A}`;
      case 'res': return `${CG.fmtOhms(p.v)} · <b>${A}</b> · ${CG.fmtVolts(Math.abs(V))} across`;
      case 'pot': return `${CG.fmtOhms(CG.potR(p))} · <b>${A}</b>`;
      case 'led': return p.burnt ? `LED ${p.id || ''} burnt out` : `LED ${p.id || ''} · <b>${pct(CG.brightness(I))}</b> · ${A}`;
      case 'bat': return `${p.v} V battery · <b>${A}</b>`;
      case 'sw': return `Switch ${p.id || ''} · ${p.on ? 'closed' : 'open'}`;
      case 'cap': return `${CG.fmtFarads(p.v)} · <b>${CG.fmtVolts(p.vc || 0)}</b>`;
    }
    return '';
  }
  function volts(g) {
    if (!G.res) return NaN;
    return CG.pointVoltage(G.res, g);
  }
  function showTip(p, touch) {
    if (!G.res) return;
    const dot = nearestDot(p.x, p.y);
    let html = '';
    if (dot && dot.d < 0.26) {
      const v = volts(dot.g);
      if (!isNaN(v)) html = `<b>${CG.fmtVolts(v)}</b>`;
      const tp = Object.keys(G.points).find((k) => G.points[k][0] === dot.g[0] && G.points[k][1] === dot.g[1]);
      if (tp) html = `${tp}: ` + (html || 'not wired');
    } else {
      const edge = nearestEdge(p.x, p.y);
      if (edge && edge.part) html = partSummary(edge.part, G.parts.indexOf(edge.part));
    }
    if (!html) { hideTip(); return; }
    tipEl.innerHTML = html;
    tipEl.hidden = false;
    tipEl.style.left = p.x + 'px';
    tipEl.style.top = (p.y - (touch ? 46 : 0)) + 'px';
  }
  function hideTip() { tipEl.hidden = true; }

  function openInsp(p) { G.insp = { part: p }; inspEl.hidden = false; renderInsp(true); }
  function closeInsp() { G.insp = null; inspEl.hidden = true; }
  let inspT = 0;
  function renderInsp(force) {
    if (!G.insp) return;
    const p = G.insp.part;
    const i = G.parts.indexOf(p);
    if (i < 0) { closeInsp(); return; }
    const now = performance.now();
    if (!force && now - inspT < 150) return;
    inspT = now;
    const r = G.res;
    const I = r ? r.I[i] : 0, V = r ? r.V[i] : 0;
    const rows = [];
    let title = '', note = '', controls = '';
    const row = (k, v) => rows.push(`<dt>${k}</dt><dd>${v}</dd>`);
    if (p.k === 'res') {
      title = `Resistor ${CG.fmtOhms(p.v)}`;
      row('Current', CG.fmtAmps(Math.abs(I))); row('Voltage across', CG.fmtVolts(Math.abs(V))); row('Power', (I * V * 1000).toFixed(1) + ' mW');
      note = 'V = I × R, so the voltage across it is its current times its resistance.';
    } else if (p.k === 'pot') {
      title = `Dial (potentiometer) ${CG.fmtOhms(p.max)}`;
      row('Set to', CG.fmtOhms(CG.potR(p))); row('Current', CG.fmtAmps(Math.abs(I))); row('Voltage across', CG.fmtVolts(Math.abs(V)));
      controls = `<input type="range" min="0" max="1000" value="${Math.round(p.pos * 1000)}" aria-label="Dial setting" data-pot>`;
    } else if (p.k === 'led') {
      const c = CG.LED_COLORS[p.color];
      title = `${c.name[0].toUpperCase() + c.name.slice(1)} LED ${p.id || ''}`;
      if (p.burnt) note = 'Burnt out: it took more than 30 mA. Fit a new one, and give it more resistance this time.';
      else {
        row('Brightness', pct(CG.brightness(I))); row('Current', CG.fmtAmps(I)); row('Voltage across', CG.fmtVolts(V));
        note = I < 0.0002 && V < c.vf - 0.3 ? `It needs about ${c.vf.toFixed(1)} V across it, anode (+) to cathode (−), before it lights.` : `Full brightness is 20 mA; past 30 mA it burns out.`;
      }
    } else if (p.k === 'bat') {
      title = `${p.v} V battery`;
      row('Current out', CG.fmtAmps(I)); row('Terminal voltage', CG.fmtVolts(-V)); row('Power', (I * -V * 1000).toFixed(0) + ' mW');
      note = I > CG.SHORT_AMPS ? 'Short circuit! Almost nothing but the battery’s own 0.5 Ω is holding the current back.' : 'It has 0.5 Ω inside, so its voltage sags a little under load.';
    } else if (p.k === 'sw') {
      title = `Switch ${p.id || ''}`;
      row('State', p.on ? 'closed (current flows)' : 'open (no current)');
      if (p.on) row('Current', CG.fmtAmps(Math.abs(I)));
    } else if (p.k === 'cap') {
      title = `Capacitor ${CG.fmtFarads(p.v)}`;
      row('Charged to', CG.fmtVolts(p.vc || 0)); row('Current', CG.fmtAmps(Math.abs(I)));
      row('Energy', (0.5 * p.v * (p.vc || 0) ** 2 * 1000).toFixed(1) + ' mJ');
      note = 'Through a resistor R it charges in about R × C seconds.';
    } else if (p.k === 'wire') {
      title = 'Wire'; row('Voltage', CG.fmtVolts(volts(p.a))); row('Current', CG.fmtAmps(Math.abs(I)));
    }
    const btns = [];
    if (p.k === 'sw') btns.push(`<button class="cg-btn cg-primary" data-i="toggle">${p.on ? 'Open' : 'Close'} it</button>`);
    if (p.k === 'led' && p.burnt) btns.push('<button class="cg-btn cg-primary" data-i="fix">Fit a new LED</button>');
    if (!p.locked && (p.k === 'bat' || p.k === 'led')) btns.push('<button class="cg-btn" data-i="flip">Flip</button>');
    if (!p.locked) btns.push('<button class="cg-btn" data-i="del">Remove</button>');
    if (p.locked) note = (note ? note + ' ' : '') + 'Planted here for good.';
    const html = `<h3>${title}<button data-i="close" aria-label="Close">×</button></h3><dl>${rows.join('')}</dl>${controls}${note ? `<p class="cg-note">${note}</p>` : ''}<div class="cg-row">${btns.join('')}</div>`;
    if (force || !inspEl.querySelector('input[data-pot]')) inspEl.innerHTML = html;
    else {
      // keep the slider under the finger; refresh only the numbers
      const dl = inspEl.querySelector('dl');
      if (dl) dl.innerHTML = rows.join('');
    }
  }
  function setPot(p, pos) {
    p.pos = Math.max(0, Math.min(1, pos));
    G.dirty = true;
    G.sim.rebuild();
    saveBoard();
    scheduleCheck();
    renderInsp(true);
  }
  inspEl.addEventListener('input', (e) => {
    if (e.target.matches('[data-pot]') && G.insp) {
      const p = G.insp.part;
      p.pos = e.target.value / 1000;
      G.dirty = true;
      G.sim.rebuild();
      saveBoard();
      scheduleCheck();
      renderInsp(false);
    }
  });
  inspEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b || !G.insp) return;
    const p = G.insp.part;
    const a = b.dataset.i;
    if (a === 'close') return closeInsp();
    if (a === 'toggle') toggleSwitch(p);
    if (a === 'fix') fixLed(p);
    if (a === 'flip') { pushHistory(); [p.a, p.b] = [p.b, p.a]; afterChange(); }
    if (a === 'del') { pushHistory(); removePart(p); afterChange(); return; }
    renderInsp(true);
  });

  let toastTimer = 0;
  function toast(msg, warn = false, ms = 2800) {
    toastEl.textContent = msg;
    toastEl.classList.toggle('cg-warn', warn);
    toastEl.classList.add('cg-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('cg-show'), ms);
  }

  /* ---------- particles ---------- */
  function mid(a, b) { const [ax, ay] = toS(a), [bx, by] = toS(b); return [(ax + bx) / 2, (ay + by) / 2]; }
  function puff(a, b, rgb, n) {
    if (reduceMotion) return;
    const [x, y] = mid(a, b);
    for (let k = 0; k < n; k++) G.particles.push({ t: 'smoke', x, y, vx: (Math.random() - 0.5) * 30, vy: -20 - Math.random() * 30, r: G.s * 0.06, life: 0, max: 0.8 + Math.random() * 0.6, rgb });
  }
  function sparkle(a, b) {
    if (reduceMotion) return;
    const [x, y] = mid(a, b);
    for (let k = 0; k < 6; k++) {
      const ang = Math.random() * Math.PI * 2, sp = 40 + Math.random() * 60;
      G.particles.push({ t: 'spark', x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0, max: 0.35, rgb: '255,230,150' });
    }
  }
  function celebrate() {
    if (reduceMotion) return;
    for (const p of G.parts) {
      if (p.k !== 'led') continue;
      const [x, y] = mid(p.a, p.b);
      const rgb = CG.LED_COLORS[p.color].rgb;
      for (let k = 0; k < 14; k++) {
        const ang = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 140;
        G.particles.push({ t: 'petal', x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 80, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 10, life: 0, max: 1.4 + Math.random() * 0.6, rgb });
      }
    }
  }
  function onBurn(list) {
    for (const { part, amps } of list) {
      puff(part.a, part.b, '120,120,120', 14);
      const [x, y] = mid(part.a, part.b);
      if (!reduceMotion) for (let k = 0; k < 10; k++) {
        const ang = Math.random() * Math.PI * 2, sp = 80 + Math.random() * 120;
        G.particles.push({ t: 'spark', x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0, max: 0.4, rgb: '255,200,80' });
      }
      toast(`Pop! LED ${part.id || ''} burnt out: ${CG.fmtAmps(amps)} is more than the 30 mA it can take. Tap it to fit a new one.`, true, 4200);
    }
  }

  /* ---------- the loop ---------- */
  let lastT = 0;
  function frame(t) {
    const dt = lastT ? Math.min(0.05, Math.max(0, (t - lastT) / 1000)) : 0.016;
    lastT = t;
    step(dt);
    animate(dt);
    draw();
    if (G.insp) renderInsp(false);
    requestAnimationFrame(frame);
  }
  function step(dt) {
    if (!G.sim) return;
    if (G.hasCaps) {
      const n = Math.max(1, Math.ceil(dt / 0.002));
      for (let k = 0; k < n; k++) {
        const r = G.sim.step(dt / n);
        if (r.burnt.length) onBurn(r.burnt);
      }
      G.res = G.sim.last;
      if (G.mode === 'sandbox' && performance.now() - (G.sideT || 0) > 300) { G.sideT = performance.now(); renderSide(); }
    } else if (G.dirty || !G.res) {
      let r = G.sim.step(0);
      if (r.burnt.length) { onBurn(r.burnt); r = G.sim.step(0); }
      G.res = r;
      if (G.mode === 'sandbox') renderSide();
    }
    G.dirty = false;
    // short circuits
    let short = 0;
    G.parts.forEach((p, i) => { if (p.k === 'bat' && G.res && Math.abs(G.res.I[i]) > CG.SHORT_AMPS) short = Math.max(short, Math.abs(G.res.I[i])); });
    if (short) {
      G.shortT += dt;
      if (G.shortT > 0.3 && performance.now() - G.shortWarned > 8000) {
        G.shortWarned = performance.now();
        toast(`Short circuit! ${short.toFixed(1)} A is pouring out of the battery with nothing to slow it down.`, true, 4000);
      }
    } else G.shortT = 0;
  }
  const SPACING = 0.25;
  function speedOf(I) {
    const a = Math.abs(I);
    if (a < 5e-5) return 0;
    return Math.sign(I) * Math.min(8, 1.5 * a / CG.LED_RATED);   // cells per second, proportional to the current
  }
  function animate(dt) {
    if (G.res) {
      G.parts.forEach((p, i) => {
        const v = speedOf(G.res.I[i]);
        let ph = (G.phase.get(p.uid) || 0) + v * dt;
        ph = ((ph % SPACING) + SPACING) % SPACING;
        G.phase.set(p.uid, ph);
      });
    }
    for (const q of G.particles) {
      q.life += dt;
      q.x += q.vx * dt; q.y += q.vy * dt;
      if (q.t === 'petal') { q.vy += 260 * dt; q.vx *= 0.99; q.rot += q.vr * dt; }
      if (q.t === 'smoke') { q.r += 18 * dt; q.vx *= 0.97; }
    }
    G.particles = G.particles.filter((q) => q.life < q.max);
  }

  /* ---------- drawing ---------- */
  function resize() {
    const dpr = Math.min(3, devicePixelRatio || 1);
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  const COPPER = '#e2a75b', COPPER_LOCK = '#b88545';
  function lead(x1, x2, s, locked) {
    ctx.strokeStyle = locked ? COPPER_LOCK : COPPER;
    ctx.lineWidth = Math.max(2.5, s * 0.06);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x1, 0); ctx.lineTo(x2, 0); ctx.stroke();
  }
  function liveB(i) { return G.res ? CG.brightness(G.res.I[i]) : 0; }

  function drawBody(p, i, s) {
    const L = s / 2;
    switch (p.k) {
      case 'wire': lead(-L, L, s, p.locked); break;
      case 'res': {
        lead(-L, -s * 0.27, s, p.locked); lead(s * 0.27, L, s, p.locked);
        rr(-s * 0.28, -s * 0.1, s * 0.56, s * 0.2, s * 0.08);
        ctx.fillStyle = '#d8bf8c'; ctx.fill();
        ctx.strokeStyle = '#8a7348'; ctx.lineWidth = 1; ctx.stroke();
        const bands = CG.resistorBands(p.v);
        const xs = [-0.17, -0.09, -0.01, 0.15];
        bands.forEach((c, k) => { ctx.fillStyle = c; ctx.fillRect(xs[k] * s, -s * 0.1, s * 0.045, s * 0.2); });
        break;
      }
      case 'pot': {
        lead(-L, -s * 0.27, s, p.locked); lead(s * 0.27, L, s, p.locked);
        rr(-s * 0.28, -s * 0.1, s * 0.56, s * 0.2, s * 0.08);
        ctx.fillStyle = '#6fa3bd'; ctx.fill();
        ctx.fillStyle = '#b8e2f5';
        ctx.fillRect(-s * 0.25, -s * 0.035, s * 0.5 * p.pos, s * 0.07);
        ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, s * 0.025);
        ctx.beginPath(); ctx.moveTo(-s * 0.2, s * 0.17); ctx.lineTo(s * 0.18, -s * 0.16); ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.moveTo(s * 0.22, -s * 0.2); ctx.lineTo(s * 0.1, -s * 0.16); ctx.lineTo(s * 0.18, -s * 0.08); ctx.fill();
        break;
      }
      case 'bat': {
        const hot = G.res && Math.abs(G.res.I[i]) > CG.SHORT_AMPS;
        lead(-L, -s * 0.3, s, p.locked); lead(s * 0.3, L, s, p.locked);
        rr(-s * 0.3, -s * 0.14, s * 0.6, s * 0.28, s * 0.05);
        ctx.fillStyle = hot ? '#5a2620' : '#2b3139'; ctx.fill();
        ctx.strokeStyle = hot ? '#ff7a59' : '#7d8a96'; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.fillStyle = '#d9a441';
        ctx.fillRect(s * 0.1, -s * 0.14, s * 0.2, s * 0.28);
        ctx.fillStyle = '#c8ccd0';
        rr(s * 0.3, -s * 0.06, s * 0.05, s * 0.12, 2); ctx.fill();
        break;
      }
      case 'sw': {
        lead(-L, -s * 0.2, s, p.locked); lead(s * 0.2, L, s, p.locked);
        rr(-s * 0.28, -s * 0.13, s * 0.56, s * 0.26, s * 0.06);
        ctx.fillStyle = '#18251d'; ctx.fill();
        ctx.strokeStyle = '#33503f'; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = '#cfe8d6';
        for (const x of [-0.2, 0.2]) { ctx.beginPath(); ctx.arc(x * s, 0, s * 0.045, 0, 7); ctx.fill(); }
        ctx.save();
        ctx.translate(-s * 0.2, 0);
        ctx.rotate(p.on ? 0 : -0.55);
        ctx.strokeStyle = p.on ? '#8ef0a5' : '#cfd8d3';
        ctx.lineWidth = Math.max(2.5, s * 0.05); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(s * 0.4, 0); ctx.stroke();
        ctx.restore();
        break;
      }
      case 'cap': {
        lead(-L, -s * 0.06, s, p.locked); lead(s * 0.06, L, s, p.locked);
        const q = Math.min(1, Math.abs(p.vc || 0) / 9);
        ctx.fillStyle = `rgba(120,200,255,${0.08 + 0.5 * q})`;
        ctx.fillRect(-s * 0.05, -s * 0.18 * (0.2 + 0.8 * q), s * 0.1, s * 0.36 * (0.2 + 0.8 * q));
        ctx.fillStyle = '#d4dde1';
        ctx.fillRect(-s * 0.075, -s * 0.2, s * 0.035, s * 0.4);
        ctx.fillRect(s * 0.04, -s * 0.2, s * 0.035, s * 0.4);
        break;
      }
      case 'led': {
        lead(-L, -s * 0.16, s, p.locked); lead(s * 0.16, L, s, p.locked);
        const c = CG.LED_COLORS[p.color];
        const b = p.burnt ? 0 : Math.min(1, liveB(i));
        const [r0, g0, b0] = c.rgb.split(',').map(Number);
        const mix = (v) => Math.round(v * (0.32 + 0.68 * Math.sqrt(b)));
        const fill = p.burnt ? '#3d3d3d' : `rgb(${mix(r0)},${mix(g0)},${mix(b0)})`;
        ctx.fillStyle = fill;
        for (let k = 0; k < 6; k++) {
          const a = k * Math.PI / 3;
          ctx.beginPath();
          ctx.ellipse(Math.cos(a) * s * 0.12, Math.sin(a) * s * 0.12, s * 0.1, s * 0.065, a, 0, 7);
          ctx.fill();
        }
        ctx.fillStyle = p.burnt ? '#1a1a1a' : b > 0.05 ? '#fff6d0' : '#4a3d24';
        ctx.beginPath(); ctx.arc(0, 0, s * 0.085, 0, 7); ctx.fill();
        // the diode arrow: anode (a) to cathode (b)
        ctx.fillStyle = p.burnt ? '#777' : '#2a2110';
        const t = s * 0.05;
        ctx.beginPath(); ctx.moveTo(-t, -t); ctx.lineTo(t * 0.8, 0); ctx.lineTo(-t, t); ctx.closePath(); ctx.fill();
        ctx.fillRect(t * 0.8, -t, Math.max(1.2, s * 0.012), 2 * t);
        if (p.burnt) {
          ctx.strokeStyle = '#ff6b6b'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(-s * 0.15, -s * 0.15); ctx.lineTo(s * 0.15, s * 0.15); ctx.moveTo(s * 0.15, -s * 0.15); ctx.lineTo(-s * 0.15, s * 0.15); ctx.stroke();
        }
        break;
      }
    }
  }

  function withPart(p, fn) {
    const [ax, ay] = toS(p.a), [bx, by] = toS(p.b);
    ctx.save();
    ctx.translate((ax + bx) / 2, (ay + by) / 2);
    ctx.rotate(Math.atan2(by - ay, bx - ax));
    fn();
    ctx.restore();
  }

  /** The brightness band an LED is aiming for right now (for the switches as they are), or null. */
  function targetFor(p) {
    if (G.mode === 'daily') {
      const L = G.puzzle.leds.find((q) => q.id === p.id);
      return L && p.locked ? [L.lo / 100, L.hi / 100] : null;
    }
    if (G.mode !== 'levels' || !p.id) return null;
    for (const g of G.level.goals) {
      if (!g.leds || !(p.id in g.leds)) continue;
      const set = g.set || {};
      const match = Object.keys(set).every((k) => { const s = G.parts.find((q) => q.k === 'sw' && q.id === k); return s && !!s.on === !!set[k]; });
      if (match) return g.leds[p.id];
    }
    return null;
  }

  function draw() {
    resize();
    layout();
    const w = cv.clientWidth, h = cv.clientHeight, s = G.s;
    ctx.clearRect(0, 0, w, h);
    const bg = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
    bg.addColorStop(0, '#11241a'); bg.addColorStop(1, '#0a130e');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

    // dots
    const used = new Set();
    for (const p of G.parts) { used.add(CG.pk(p.a[0], p.a[1])); used.add(CG.pk(p.b[0], p.b[1])); }
    for (let y = 0; y < G.H; y++) for (let x = 0; x < G.W; x++) {
      const [sx, sy] = toS([x, y]);
      const on = used.has(CG.pk(x, y));
      ctx.fillStyle = on ? '#e2a75b' : '#2f4b3a';
      ctx.beginPath(); ctx.arc(sx, sy, on ? Math.max(3, s * 0.06) : Math.max(2, s * 0.04), 0, 7); ctx.fill();
    }
    // test points
    for (const [name, g] of Object.entries(G.points)) {
      const [sx, sy] = toS(g);
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx, sy, s * 0.13, 0, 7); ctx.stroke();
      label(name + (G.res && !isNaN(volts(g)) ? ' ' + CG.fmtVolts(volts(g)) : ''), sx + s * 0.18, sy - s * 0.18, '#ffd166', 'left');
    }
    // planted beds
    for (const p of G.parts) {
      if (!p.locked || p.k === 'wire') continue;
      withPart(p, () => {
        rr(-s * 0.42, -s * 0.2, s * 0.84, s * 0.4, s * 0.12);
        ctx.fillStyle = 'rgba(142,240,165,0.06)'; ctx.fill();
        ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(142,240,165,0.22)'; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
      });
    }
    // wires, then the current, then the parts on top
    G.parts.forEach((p, i) => { if (p.k === 'wire') withPart(p, () => drawBody(p, i, s)); });
    if (G.res) drawCurrent(s);
    G.parts.forEach((p, i) => { if (p.k !== 'wire') withPart(p, () => drawBody(p, i, s)); });

    // glow
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    G.parts.forEach((p, i) => {
      if (p.k !== 'led' || p.burnt) return;
      const b = liveB(i);
      if (b < 0.01) return;
      const [x, y] = mid(p.a, p.b);
      const rad = s * (0.35 + 0.65 * Math.min(1.5, b));
      const gr = ctx.createRadialGradient(x, y, 0, x, y, rad);
      const al = Math.min(0.85, 0.25 + 0.6 * Math.sqrt(b));
      gr.addColorStop(0, `rgba(${CG.LED_COLORS[p.color].rgb},${al})`);
      gr.addColorStop(1, `rgba(${CG.LED_COLORS[p.color].rgb},0)`);
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.fill();
    });
    ctx.restore();

    // gauges and labels
    G.parts.forEach((p, i) => {
      const [x, y] = mid(p.a, p.b);
      const vertical = p.a[0] === p.b[0];
      const lx = vertical ? x + s * 0.2 : x, ly = vertical ? y : y - s * 0.24;
      const align = vertical ? 'left' : 'center';
      if (p.k === 'led') {
        const tgt = targetFor(p);
        const b = p.burnt ? 0 : liveB(i);
        if (tgt) gauge(x, y, s, tgt, b);
        const txt = `${p.id ? p.id + ' ' : ''}${p.burnt ? 'burnt' : pct(b)}`;
        const off = tgt ? 0.42 : 0.3;
        label(txt, vertical ? x + s * off : x, vertical ? y : y - s * (off + 0.04), p.burnt ? '#ff8a80' : '#e9f4ec', align);
      } else if (p.k === 'res') label(CG.fmtOhms(p.v), lx, ly, '#e9dcc0', align);
      else if (p.k === 'pot') label(CG.fmtOhms(CG.potR(p)), lx, ly, '#bfe3f2', align);
      else if (p.k === 'cap') label(CG.fmtFarads(p.v), lx + (vertical ? s * 0.06 : 0), ly, '#cde7f5', align);
      else if (p.k === 'bat') {
        label(p.v + ' V', lx + (vertical ? s * 0.02 : 0), ly + (vertical ? 0 : -s * 0.02), '#f2d58f', align);
        // + and − marks at the ends
        const [ax, ay] = toS(p.a), [bx, by] = toS(p.b);
        const ux = (bx - ax) / s, uy = (by - ay) / s;
        label('+', x + ux * s * 0.2 - uy * s * 0.26, y + uy * s * 0.2 + ux * s * 0.26, '#ffd166', 'center', 1.25);
        label('−', x - ux * s * 0.2 - uy * s * 0.26, y - uy * s * 0.2 + ux * s * 0.26, '#9db8a6', 'center', 1.25);
      } else if (p.k === 'sw' && p.id) label(p.id, lx, ly, p.on ? '#8ef0a5' : '#cfd8d3', align);
    });

    // hover preview
    if (G.hover && !drag) drawHover(s);
    else if (drag && G.hover && PART_KINDS.includes(G.tool) && drag.dot) drawDragPreview(s);

    // particles
    for (const q of G.particles) {
      const f = 1 - q.life / q.max;
      if (q.t === 'smoke') { ctx.fillStyle = `rgba(${q.rgb},${0.35 * f})`; ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, 7); ctx.fill(); }
      else if (q.t === 'spark') { ctx.fillStyle = `rgba(${q.rgb},${f})`; ctx.fillRect(q.x - 1.5, q.y - 1.5, 3, 3); }
      else if (q.t === 'petal') {
        ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.rot);
        ctx.fillStyle = `rgba(${q.rgb},${Math.min(1, f * 1.5)})`;
        ctx.beginPath(); ctx.ellipse(0, 0, s * 0.07, s * 0.035, 0, 0, 7); ctx.fill();
        ctx.restore();
      }
    }
  }

  function drawCurrent(s) {
    const R = Math.max(1.8, s * 0.038);
    G.parts.forEach((p, i) => {
      const I = G.res.I[i];
      if (Math.abs(I) < 5e-5) return;
      if (p.k === 'led' && p.burnt) return;
      const [ax, ay] = toS(p.a), [bx, by] = toS(p.b);
      const ph = G.phase.get(p.uid) || 0;
      const over = Math.abs(I) > CG.SHORT_AMPS;
      ctx.fillStyle = over ? '#ff8a5c' : '#fff3a6';
      for (let t = ph; t <= 1.0001; t += SPACING) {
        const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
        ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.fill();
      }
    });
  }

  function gauge(x, y, s, [lo, hi], b) {
    const rad = s * 0.3, a0 = Math.PI * 0.75, span = Math.PI * 1.5, max = 1.5;
    const ang = (v) => a0 + span * Math.min(1, Math.max(0, v / max));
    ctx.lineCap = 'butt';
    ctx.lineWidth = Math.max(2, s * 0.03);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath(); ctx.arc(x, y, rad, a0, a0 + span); ctx.stroke();
    ctx.strokeStyle = 'rgba(142,240,165,0.85)';
    ctx.lineWidth = Math.max(3, s * 0.05);
    ctx.beginPath(); ctx.arc(x, y, rad, ang(lo), Math.max(ang(hi), ang(lo) + 0.06)); ctx.stroke();
    const inside = b >= lo && b <= hi;
    const a = ang(b);
    ctx.fillStyle = inside ? '#8ef0a5' : '#ffd166';
    ctx.beginPath(); ctx.arc(x + Math.cos(a) * rad, y + Math.sin(a) * rad, Math.max(3, s * 0.045), 0, 7); ctx.fill();
  }

  function label(text, x, y, color, align = 'center', scale = 1) {
    const fs = Math.max(10, Math.min(14, G.s * 0.16)) * scale;
    ctx.font = `600 ${fs}px system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(8,16,11,0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function drawHover(s) {
    const p = G.hover;
    if (G.tool === 'wire') {
      const d = nearestDot(p.x, p.y);
      if (d && d.d < 0.42) { const [x, y] = toS(d.g); ctx.strokeStyle = 'rgba(226,167,91,0.6)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, s * 0.12, 0, 7); ctx.stroke(); }
      return;
    }
    const e = nearestEdge(p.x, p.y);
    if (!e) return;
    if (G.tool === 'erase') {
      if (e.part && !e.part.locked) withPart({ a: e.a, b: e.b }, () => { rr(-s * 0.45, -s * 0.16, s * 0.9, s * 0.32, s * 0.1); ctx.fillStyle = 'rgba(255,107,107,0.22)'; ctx.fill(); });
      return;
    }
    if (PART_KINDS.includes(G.tool) && (!e.part || (!e.part.locked && e.part.k === 'wire'))) {
      const key = G.val[G.tool];
      if (!key) return;
      const [a, b] = orient(G.tool, e);
      const ghost = { ...makePart(key), a, b };
      ctx.save(); ctx.globalAlpha = 0.45;
      withPart(ghost, () => drawBody(ghost, -1, s));
      ctx.restore();
    }
  }
  function drawDragPreview(s) {
    const end = nearestDot(G.hover.x, G.hover.y);
    if (!end || !drag.moved) return;
    const a = drag.dot.g, b = end.g;
    if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) !== 1) return;
    const key = G.val[G.tool];
    if (!key) return;
    const ghost = { ...makePart(key), a, b };
    ctx.save(); ctx.globalAlpha = 0.55;
    withPart(ghost, () => drawBody(ghost, -1, s));
    ctx.restore();
  }

  /* ---------- dialogs ---------- */
  for (const d of document.querySelectorAll('dialog')) {
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  }
  $('cg-help-btn').addEventListener('click', () => $('cg-help').showModal());

  function showLevels() {
    const done = store.get('done', {});
    $('cg-level-grid').innerHTML = LEVELS.map((L, i) =>
      `<button data-level="${i}" class="${done[L.id] != null ? 'cg-done' : ''} ${i === G.levelIdx && G.mode === 'levels' ? 'cg-cur' : ''}"><small>${i + 1}</small>${L.title}</button>`).join('');
    $('cg-levels-dlg').showModal();
  }
  $('cg-level-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-level]');
    if (!b) return;
    $('cg-levels-dlg').close();
    openLevel(+b.dataset.level);
  });

  function showLevelWin(first) {
    if (G.mode !== 'levels' || !G.solved) return;
    const last = G.levelIdx === LEVELS.length - 1;
    const doneCount = Object.keys(store.get('done', {})).length;
    $('cg-win-body').innerHTML = `<div class="cg-big">🌸</div><h2>In bloom!</h2>
      <p>${G.level.title}: done${first ? '' : ' again'}. ${doneCount} of ${LEVELS.length} levels grown.</p>
      ${last ? '<p>That’s the whole garden. Try today’s daily puzzle, or build anything you like in the sandbox.</p>' : ''}
      <div class="cg-row" style="justify-content:center">
        <button class="cg-btn" data-w="stay">Stay here</button>
        ${last ? '<button class="cg-btn cg-primary" data-w="daily">Daily puzzle</button>' : '<button class="cg-btn cg-primary" data-w="next">Next level →</button>'}
      </div>`;
    $('cg-win').showModal();
  }

  function shareText() {
    const P = G.puzzle, log = store.get('daily-log', {});
    const n = log[G.day];
    const st = streakInfo();
    const dots = P.leds.map((L) => CG.LED_COLORS[L.color].emoji).join('');
    const vs = n < P.par ? `${P.par - n} under par 🌟` : n === P.par ? 'par ⭐' : `par ${P.par}`;
    const url = location.origin && location.origin !== 'null' ? location.origin + location.pathname : '';
    return `Circuit Garden 🌱 ${G.day}\n${dots} all glowing right with ${n} resistor${n === 1 ? '' : 's'} (${vs})\nStreak: ${st.streak} day${st.streak === 1 ? '' : 's'} 🔥${url ? '\n' + url : ''}`;
  }
  function showDailyWin() {
    if (G.mode !== 'daily') return;
    const log = store.get('daily-log', {});
    const n = log[G.day];
    if (n == null) return;
    const P = G.puzzle;
    const verdict = n < P.par ? 'Under par! The generator didn’t find that one.' : n === P.par ? 'Right on par.' : `Par is ${P.par}. Can you trim it?`;
    $('cg-win-body').innerHTML = `<div class="cg-big">🌸</div><h2>Garden in bloom</h2>
      <p>Every light on target with <b>${n}</b> resistor${n === 1 ? '' : 's'}. ${verdict}</p>
      <div class="cg-share" id="cg-share-text">${shareText().replace(/</g, '&lt;')}</div>
      <div class="cg-row" style="justify-content:center">
        <button class="cg-btn" data-w="stay">Keep trimming</button>
        <button class="cg-btn cg-primary" data-w="share">${navigator.share ? 'Share' : 'Copy'}</button>
      </div>`;
    $('cg-win').showModal();
  }
  $('cg-win').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-w]');
    if (!b) return;
    const w = b.dataset.w;
    if (w === 'next') { $('cg-win').close(); openLevel(G.levelIdx + 1); }
    else if (w === 'daily') { $('cg-win').close(); openDaily(); }
    else if (w === 'stay') $('cg-win').close();
    else if (w === 'share') {
      const text = shareText();
      try {
        if (navigator.share) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); b.textContent = 'Copied!'; }
      } catch { /* cancelled */ }
    }
  });

  for (const b of document.querySelectorAll('.cg-modes button')) {
    b.addEventListener('click', () => {
      const m = b.dataset.mode;
      if (m === 'levels') openLevel(store.get('level', 0));
      else if (m === 'daily') openDaily();
      else openSandbox();
    });
  }

  /* ---------- the site's bars ---------- */
  // On thievery.co.uk the site adds a sticky bar on top (and, on phones, a fixed tab bar
  // along the bottom). Measure them so the game fits between; standalone both are 0.
  function measureChrome() {
    const bar = document.querySelector('.site-bar');
    const top = bar ? Math.max(0, Math.round(bar.getBoundingClientRect().height)) : 0;
    const tabs = bar && bar.querySelector('.menu-nav');
    const bottom = tabs && getComputedStyle(tabs).position === 'fixed' ? Math.max(0, Math.round(innerHeight - tabs.getBoundingClientRect().top)) : 0;
    const root = document.documentElement;
    root.style.setProperty('--cg-top', top + 'px');
    root.style.setProperty('--cg-bottom', bottom + 'px');
    root.classList.toggle('cg-on-site', !!bar);
  }
  measureChrome();
  addEventListener('resize', measureChrome);
  addEventListener('load', measureChrome);
  if (window.ResizeObserver && document.querySelector('.site-bar')) new ResizeObserver(measureChrome).observe(document.querySelector('.site-bar'));

  /* ---------- start ---------- */
  function route() {
    const h = location.hash.slice(1);
    let m;
    if ((m = /^level-(\d+)$/.exec(h))) openLevel(+m[1] - 1);
    else if ((m = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(h))) openDaily(m[1]);
    else if (h === 'daily') openDaily();
    else if (h === 'sandbox') openSandbox();
    else openLevel(store.get('level', 0));
  }
  route();
  addEventListener('hashchange', route);   // a link to #daily or #level-5 from elsewhere on the page
  if (!store.get('seen', false)) {
    store.set('seen', true);
    setTimeout(() => toast('Welcome to the garden. Wire the battery to the light: drag along the dots.', false, 5000), 400);
  }
  window.cgGame = G;   // for poking at from the console
  requestAnimationFrame(frame);
})();
