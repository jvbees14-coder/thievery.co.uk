// The front hall, and the ledger behind it.
//
// This starts the real server against a throwaway data directory and checks
// the two things the move to /cards turned on:
//
//   * Where everything now lives. The hall asks for a name, the card table
//     does not, and every link that pointed at the old addresses still lands
//     somewhere sensible.
//   * That a round played by somebody signed in is actually counted, once,
//     against their account — and that a round played by a stranger is
//     counted nowhere.
//
// The round is played out for real over a socket, three signed-in clients at
// a three-hand table, because the whole point of the figures is that they
// come off a table rather than out of a function called directly.
//
//   npm run test:site

import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'thievery-site-'));

let PORT = 0;
let child = null;

function startServer() {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
      env: {
        ...process.env,
        PORT: '0',
        THIEVERY_DATA_DIR: DATA_DIR,
        THIEVERY_BOT_PACE: '0.012',
        THIEVERY_ADMIN_USERNAME: 'house',
        THIEVERY_ADMIN_PASSWORD: 'the-house-always-wins',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    child.stdout.on('data', (d) => {
      const at = String(d).match(/running at http:\/\/localhost:(\d+)/);
      if (at) {
        PORT = Number(at[1]);
        resolve();
      }
    });
    child.on('exit', (code) => reject(new Error(`server exited early (${code})`)));
  });
}

let checks = 0;
function check(what, fn) {
  return Promise.resolve(fn()).then(() => {
    checks += 1;
    console.log('  ok  ' + what);
  });
}

// --- a browser, more or less -----------------------------------------------
//
// Just enough of one to hold a cookie, because the cookie is the whole
// question: it is what the hall reads on an ordinary request and what the
// card table reads off the WebSocket handshake.

function visitor() {
  const jar = new Map();
  return {
    get cookie() {
      return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    async call(route, { method = 'GET', body = null, origin = `http://localhost:${PORT}` } = {}) {
      const headers = {};
      if (body) headers['Content-Type'] = 'application/json';
      if (origin) headers.Origin = origin;
      if (jar.size) headers.Cookie = this.cookie;
      const res = await fetch(`http://localhost:${PORT}/api/site/${route}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
      for (const raw of res.headers.getSetCookie?.() || []) {
        const [pair] = raw.split(';');
        const at = pair.indexOf('=');
        const name = pair.slice(0, at).trim();
        const value = pair.slice(at + 1).trim();
        if (value) jar.set(name, value);
        else jar.delete(name);
      }
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
    async page(where = '/') {
      const headers = jar.size ? { Cookie: this.cookie } : {};
      const res = await fetch(`http://localhost:${PORT}${where}`, { headers, redirect: 'manual' });
      return { status: res.status, location: res.headers.get('location'), html: await res.text() };
    },
  };
}

const ok = (res, what) => {
  assert.equal(res.status, 200, `${what}: expected 200, got ${res.status} — ${res.body.error || ''}`);
  return res.body;
};

// The document on disk lags what is in memory: a change is held for a quarter
// of a second so that a burst of them is one write, and this whole suite runs
// in about a second. So anything that reads the file waits for it rather than
// assuming it, and says what it was waiting for when it gives up.
async function shelfWhen(pred, what, ms = 6000) {
  const file = path.join(DATA_DIR, 'flashcards.json');
  const until = Date.now() + ms;
  let last = null;
  for (;;) {
    try {
      last = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (pred(last)) return last;
    } catch { /* mid-rename, or not written yet: try again */ }
    if (Date.now() > until) throw new Error(`the document never ${what} (stats: ${JSON.stringify(last?.stats)})`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

// --- a player at the table -------------------------------------------------

class Client {
  constructor(label, cookie = null) {
    this.label = label;
    this.cookie = cookie;
    this.state = null;
    this.you = null;
    this.waiters = [];
  }
  connect() {
    return new Promise((resolve, reject) => {
      // The handshake carries the session, exactly as a browser's would. This
      // is the only place the card table ever learns a name.
      this.ws = new WebSocket(`ws://localhost:${PORT}`, this.cookie ? { headers: { Cookie: this.cookie } } : {});
      this.ws.on('open', resolve);
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'state') {
          this.state = msg;
          this.you = msg.you;
          this.waiters = this.waiters.filter((w) => !w(msg));
        }
      });
    });
  }
  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }
  waitFor(pred, what = 'state', ms = 8000) {
    // Through setImmediate even when the state to hand already matches, so a
    // loop of satisfied waits still gives the socket a turn to deliver.
    if (this.state && pred(this.state)) return new Promise((r) => setImmediate(() => r(this.state)));
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`${this.label}: timed out waiting for ${what}`)), ms);
      this.waiters.push((s) => {
        if (s && pred(s)) {
          clearTimeout(t);
          resolve(s);
          return true;
        }
        return false;
      });
    });
  }
  close() {
    this.ws.close();
  }
}

const bySeat = (clients, seat) => clients.find((c) => c.you.seat === seat);
const faceDown = (g, seat) => g.seats[seat].cards.map((c, i) => (c.faceUp ? -1 : i)).filter((i) => i >= 0);
// Only the client holding a seat can see its ranks, which is what makes this
// a test harness rather than a cheat: it asks the owner.
const trueRank = (clients, seat, idx) => bySeat(clients, seat).state.game.seats[seat].cards[idx].rank;

async function lockAll(clients) {
  for (const c of clients) {
    await c.waitFor((s) => s.game && (s.game.phase === 'arrange' || s.game.phase === 'play'), 'the deal');
    if (c.state.game.phase !== 'arrange') continue;
    const cards = c.state.game.seats[c.you.seat].cards;
    c.send({ type: 'arrange:lock', order: cards.map((x) => x.id) });
  }
  for (const c of clients) await c.waitFor((s) => s.game.phase === 'play', 'play phase');
}

// Every guess right, so the first player to take a turn flips the whole table
// and the round ends quickly and without any randomness in who wins.
//
// Partnerships add a step and take some targets away: a turn opens with the
// partner offering a card, which is skipped here because the point is to end
// the round rather than to play it well, and a seat may only be guessed at
// from the other team.
async function playItOut(clients) {
  const ref = clients[0];
  for (let turn = 0; turn < 300; turn++) {
    await ref.waitFor((s) => s.game.phase !== 'play' || ['show', 'guess'].includes(s.game.step), 'a step');
    const g = ref.state.game;
    if (g.phase !== 'play') break;
    const active = bySeat(clients, g.turn);

    if (g.step === 'show') {
      const partnerSeat = (g.turn + 2) % g.numSeats;
      const partner = bySeat(clients, partnerSeat);
      await partner.waitFor((s) => s.game.step === 'show' && s.game.turn === g.turn, 'the show step');
      partner.send({ type: 'show:skip' });
      await ref.waitFor((s) => s.game.step !== 'show' || s.game.turn !== g.turn, 'the show to pass');
      continue;
    }

    await active.waitFor((s) => s.game.step === 'guess' && s.game.turn === g.turn && s.game.log.length >= g.log.length, 'fresh state');
    const ag = active.state.game;
    const targets = [];
    ag.seats.forEach((s, si) => {
      if (si === g.turn || s.team === ag.seats[g.turn].team) return;
      faceDown(ag, si).forEach((idx) => targets.push({ seat: si, idx }));
    });
    assert.ok(targets.length, 'the active player should always have a card to guess');
    const t = targets[0];
    const logLen = g.log.length;
    active.send({ type: 'guess', target: t, rank: trueRank(clients, t.seat, t.idx) });
    await ref.waitFor((s) => s.game.log.length > logLen || s.game.phase !== 'play', 'the result');
  }
  await ref.waitFor((s) => s.game.phase === 'ended', 'the end of the round');
  return ref.state.game;
}

// ---------------------------------------------------------------------------

async function run() {
  await startServer();
  console.log(`site: server on ${PORT}, data in ${DATA_DIR}\n`);

  // --- where everything lives ----------------------------------------------

  const stranger = visitor();

  await check('a stranger at "/" is shown the door, not the menu', async () => {
    const res = await stranger.page('/');
    assert.equal(res.status, 200);
    assert.ok(res.html.includes('Open an account'), 'expected the sign-in page');
    assert.ok(!res.html.includes('menu-grid'), 'the menu leaked to a logged-out visitor');
  });

  await check('a stranger cannot read the menu behind it', async () => {
    assert.equal((await stranger.call('me')).status, 401);
  });

  await check('the menu markup is not sitting in public/', async () => {
    assert.equal((await stranger.page('/menu.html')).status, 404);
  });

  await check('the card table is open to anybody at /cards', async () => {
    const res = await stranger.page('/cards');
    assert.equal(res.status, 200);
    assert.ok(res.html.includes('Create game'), 'expected the game page');
  });

  await check('a room link under /cards serves the table', async () => {
    const res = await stranger.page('/cards/ABCD');
    assert.equal(res.status, 200);
    assert.ok(res.html.includes('Create game'));
  });

  await check('about and privacy are open to anybody', async () => {
    for (const where of ['/about', '/privacy']) {
      const res = await stranger.page(where);
      assert.equal(res.status, 200, `${where} answered ${res.status}`);
      assert.ok(res.html.includes('class="site-foot"'), `${where} has no footer`);
      assert.ok(!res.html.includes('{{'), `${where} has a placeholder left in it`);
    }
    assert.ok((await stranger.page('/about')).html.includes('MIT'), 'the decks are credited');
    assert.ok((await stranger.page('/privacy')).html.includes('mailto:admin@thievery.co.uk'), 'the privacy page gives no address to write to');
  });

  await check('an address nobody recognises is a page, and still a 404', async () => {
    const res = await stranger.page('/no-such-page');
    assert.equal(res.status, 404);
    assert.ok(res.html.includes('Nothing here'), 'expected the not-found page');
    assert.ok(res.html.includes('href="/cards"'), 'the not-found page should point at the table');
  });

  // Gerrymander is static files out of public/gerrymander/, with no login.
  await check('/gerrymander is sent to /gerrymander/, query and all', async () => {
    const res = await stranger.page('/gerrymander?x=1');
    assert.equal(res.status, 301);
    assert.equal(res.location, '/gerrymander/?x=1');
  });

  await check('/gerrymander/ serves the game to anybody', async () => {
    const res = await stranger.page('/gerrymander/');
    assert.equal(res.status, 200);
    assert.ok(res.html.includes('id="app"') && res.html.includes('<title>Gerrymander · Thievery</title>'), 'expected the game page');
  });

  // The game is built elsewhere, so the bar is put on it as it leaves. It is
  // the public bar, with Gerrymander marked, a way home and every room, and
  // its skip link lands on the game's own <main id="app">.
  await check('/gerrymander/ carries the site bar, with Gerrymander marked', async () => {
    for (const where of ['/gerrymander/', '/gerrymander/index.html']) {
      const { html } = await stranger.page(where);
      assert.ok(html.includes('class="site-bar"'), `${where} has no site bar`);
      assert.ok(html.includes('class="site-mark wordmark" href="/"'), `${where} has no way home`);
      for (const room of ['/cards', '/flashcards', '/battle', '/switchhead', '/mindmaps']) {
        assert.ok(html.includes(`href="${room}"`), `${where} does not link to ${room}`);
      }
      assert.ok(html.includes('href="/gerrymander/" aria-current="page"'), `${where} does not mark Gerrymander as here`);
      assert.ok(html.includes('href="#app"') && html.includes('id="app"'), `${where} has a skip link to nowhere`);
      assert.ok(/href="\/shell\.css\?v=\w+"/.test(html), `${where} does not load the bar's stylesheet`);
      assert.ok(!/href="\/style\.css/.test(html), `${where} loads the site's page styles over the game's`);
      assert.ok(!html.includes('id="who"'), `${where} has an account menu, and the game has no account`);
    }
  });

  await check('the files of the game come back with the right types', async () => {
    const asset = (res_html) => [...res_html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)].map((m) => m[1]);
    const home = await stranger.page('/gerrymander/');
    const [js, css] = [asset(home.html).find((a) => a.endsWith('.js')), asset(home.html).find((a) => a.endsWith('.css'))];
    assert.ok(js && css, 'the page should name a script and a stylesheet');
    const want = {
      '/gerrymander/manifest.webmanifest': 'application/manifest+json',
      '/gerrymander/sw.js': 'text/javascript',
      '/gerrymander/favicon.svg': 'image/svg+xml',
      '/gerrymander/icons/icon-192.png': 'image/png',
      [`/gerrymander/${js}`]: 'text/javascript',
      [`/gerrymander/${css}`]: 'text/css',
    };
    for (const [where, type] of Object.entries(want)) {
      const res = await fetch(`http://localhost:${PORT}${where}`);
      assert.equal(res.status, 200, `${where} should be served`);
      assert.ok((res.headers.get('content-type') || '').startsWith(type), `${where} came back as ${res.headers.get('content-type')}`);
      if (where.endsWith('sw.js')) assert.equal(res.headers.get('cache-control'), 'no-cache', 'the worker must be revalidated');
      await res.arrayBuffer();
    }
  });

  await check('the manifest only names icons that exist', async () => {
    const m = JSON.parse((await stranger.page('/gerrymander/manifest.webmanifest')).html);
    for (const icon of m.icons) {
      const res = await fetch(new URL(icon.src, `http://localhost:${PORT}/gerrymander/`));
      assert.equal(res.status, 200, `${icon.src} is named in the manifest but missing`);
      assert.equal(res.headers.get('content-type'), icon.type);
      await res.arrayBuffer();
    }
  });

  await check("a miss under /gerrymander/ is the site's own 404", async () => {
    const res = await stranger.page('/gerrymander/nonexistent');
    assert.equal(res.status, 404);
    assert.ok(res.html.includes('Nothing here'), 'expected the not-found page');
  });

  await check('the bar links to Gerrymander, and the door lists it nowhere else', async () => {
    const res = await stranger.page('/');
    assert.equal(res.html.split('href="/gerrymander/"').length - 1, 2, "expected the bar's link and the row under More, and no other");
    assert.ok(res.html.includes('class="menu-nav-link site-extra" href="/gerrymander/"'), 'the bar does not link to Gerrymander');
  });

  // Lockup is one view and two files: no login, no API, nothing kept on our
  // side. It is a plain page to the server, so it gets the whole of the site's
  // head, the public bar with itself marked, and the footer.
  await check('/lockup serves the game to anybody, with the bar and Lockup marked', async () => {
    const res = await stranger.page('/lockup');
    assert.equal(res.status, 200);
    assert.ok(res.html.includes('id="lk-board"') && res.html.includes('<title>Lockup · Thievery</title>'), 'expected the game page');
    assert.ok(res.html.includes('class="site-bar"') && res.html.includes('class="site-foot"'), '/lockup has no bar or no footer');
    assert.ok(res.html.includes('href="/lockup" aria-current="page"'), '/lockup does not mark Lockup as here');
    assert.ok(!res.html.includes('id="who"'), '/lockup has an account menu, and the game has no account');
    for (const [where, type] of [['/lockup-rules.js', 'text/javascript'], ['/lockup.js', 'text/javascript'], ['/lockup.css', 'text/css']]) {
      assert.ok(new RegExp(`"${where.replace('.', '\\.')}\\?v=[0-9a-f]{10}"`).test(res.html), `the page does not name a versioned ${where}`);
      const file = await fetch(`http://localhost:${PORT}${where}`);
      assert.equal(file.status, 200, `${where} should be served`);
      assert.ok((file.headers.get('content-type') || '').startsWith(type), `${where} came back as ${file.headers.get('content-type')}`);
      await file.arrayBuffer();
    }
  });

  // A phone's tab bar is four rooms and More, and More's sheet is where the
  // rest of the site is reached from: it has to be on every page the bar is
  // on, Gerrymander's included, and mark the page it is opened from.
  await check('every bar carries More, and its sheet lists what has no tab', async () => {
    for (const [where, here] of [['/', ''], ['/cards', ''], ['/lockup', '/lockup'], ['/gerrymander/', '/gerrymander/'], ['/tools', '/tools'], ['/about', '']]) {
      const { html } = await stranger.page(where);
      assert.ok(html.includes('id="nav-more"') && html.includes('<dialog class="sheet more-sheet" id="more-sheet"'), `${where} has no More tab or no sheet`);
      const sheet = html.slice(html.indexOf('id="more-sheet"'), html.indexOf('</dialog>', html.indexOf('id="more-sheet"')));
      for (const row of ['/mindmaps', '/lockup', '/gerrymander/', '/pocket-universe/', '/tools']) {
        assert.ok(sheet.includes(`href="${row}"`), `${where}: More does not list ${row}`);
      }
      const marked = /id="nav-more"[^>]*aria-current="page"/.test(html);
      assert.equal(marked, !!here, `${where}: the More tab is ${marked ? '' : 'not '}marked`);
      if (here) assert.ok(sheet.includes(`href="${here}" aria-current="page"`), `${where}: its own row is not marked`);
      assert.equal(html.split('class="menu-nav-lens"').length - 1, where === '/cards' || here ? 1 : 0, `${where}: expected one lens at most, on the tab that is here`);
    }
  });

  await check('the bar links to Lockup, and the door lists it nowhere else', async () => {
    const res = await stranger.page('/');
    assert.equal(res.html.split('href="/lockup"').length - 1, 2, "expected the bar's link and the row under More, and no other");
    assert.ok(res.html.includes('class="menu-nav-link site-extra site-extra-early" href="/lockup"'), 'the bar does not link to Lockup');
  });

  // Whatever the game keeps in the browser has to be on the privacy page.
  await check('the one thing Lockup keeps in the browser is listed on /privacy', async () => {
    const script = await (await fetch(`http://localhost:${PORT}/lockup.js`)).text();
    const key = (script.match(/STORE_KEY = '([^']+)'/) || [])[1];
    assert.ok(key, 'lockup.js should name its storage key');
    assert.ok((await stranger.page('/privacy')).html.includes(`<code>${key}</code>`), `/privacy does not list ${key}`);
  });

  // Pocket Universe is Gerrymander's arrangement again: static files out of
  // public/pocket-universe/, made in another project, with the bar put on the
  // page as it leaves. Unlike Gerrymander it carries no copy of our tokens,
  // so it is sent ours, ahead of the bar's stylesheet.
  await check('/pocket-universe is sent to /pocket-universe/, query and all', async () => {
    const res = await stranger.page('/pocket-universe?x=1');
    assert.equal(res.status, 301);
    assert.equal(res.location, '/pocket-universe/?x=1');
  });

  await check('/pocket-universe/ serves the game with the bar, Pocket Universe marked', async () => {
    for (const where of ['/pocket-universe/', '/pocket-universe/index.html']) {
      const res = await stranger.page(where);
      assert.equal(res.status, 200);
      const { html } = res;
      assert.ok(html.includes('id="sky"') && html.includes('<title>Pocket Universe · Thievery</title>'), `${where}: expected the game page`);
      assert.ok(html.includes('class="site-bar"') && html.includes('class="site-mark wordmark" href="/"'), `${where} has no bar or no way home`);
      assert.ok(html.includes('href="/pocket-universe/" aria-current="page"'), `${where} does not mark Pocket Universe as here`);
      assert.ok(html.includes('href="#sky"'), `${where}: the skip link does not land on the game`);
      const tokens = html.search(/href="\/tokens\.css\?v=\w+"/), shell = html.search(/href="\/shell\.css\?v=\w+"/);
      assert.ok(tokens > 0 && shell > tokens, `${where} should load tokens.css, then shell.css`);
      assert.ok(!/href="\/style\.css/.test(html), `${where} loads the site's page styles over the game's`);
      assert.ok(!html.includes('id="who"'), `${where} has an account menu, and the game has no account`);
      // The site makes no request to anybody else, and the game must not either.
      assert.ok(!/(?:src|href)="https?:\/\//.test(html.replace(/<meta[^>]*>|<link rel="canonical"[^>]*>/g, '')), `${where} loads something from another site`);
    }
  });

  await check("Pocket Universe's files come back with the right types", async () => {
    const want = {
      '/pocket-universe/manifest.webmanifest': 'application/manifest+json',
      '/pocket-universe/sw.js': 'text/javascript',
      '/pocket-universe/icons/icon.svg': 'image/svg+xml',
      '/pocket-universe/icons/icon-192.png': 'image/png',
    };
    for (const [where, type] of Object.entries(want)) {
      const res = await fetch(`http://localhost:${PORT}${where}`);
      assert.equal(res.status, 200, `${where} should be served`);
      assert.ok((res.headers.get('content-type') || '').startsWith(type), `${where} came back as ${res.headers.get('content-type')}`);
      if (where.endsWith('sw.js')) assert.equal(res.headers.get('cache-control'), 'no-cache', 'the worker must be revalidated');
      await res.arrayBuffer();
    }
    const m = JSON.parse((await stranger.page('/pocket-universe/manifest.webmanifest')).html);
    for (const icon of m.icons) {
      const res = await fetch(new URL(icon.src, `http://localhost:${PORT}/pocket-universe/`));
      assert.equal(res.status, 200, `${icon.src} is named in the manifest but missing`);
      await res.arrayBuffer();
    }
    const miss = await stranger.page('/pocket-universe/nonexistent');
    assert.equal(miss.status, 404);
  });

  await check('the front page links to Pocket Universe from the bar, More and its card', async () => {
    const res = await stranger.page('/');
    assert.equal(res.html.split('href="/pocket-universe/"').length - 1, 3, "expected the bar's link, the row under More and the card");
    assert.ok(res.html.includes('class="menu-nav-link site-extra site-extra-late" href="/pocket-universe/"'), 'the bar does not link to Pocket Universe');
    const sheet = res.html.slice(res.html.indexOf('id="more-sheet"'), res.html.indexOf('</dialog>', res.html.indexOf('id="more-sheet"')));
    assert.ok(sheet.includes('href="/pocket-universe/"'), 'More does not list Pocket Universe');
  });

  await check('everything Pocket Universe keeps in the browser is listed on /privacy', async () => {
    const page = await (await fetch(`http://localhost:${PORT}/pocket-universe/index.html`)).text();
    const keys = new Set([...page.matchAll(/localStorage\.(?:getItem|setItem)\('([^']+)'/g)].map((m) => m[1]));
    assert.ok(keys.size >= 3, `expected the game's storage keys, found ${[...keys].join(', ') || 'none'}`);
    const privacy = (await stranger.page('/privacy')).html;
    for (const key of keys) assert.ok(privacy.includes(`<code>${key}</code>`), `/privacy does not list ${key}`);
  });

  // The science toys are Pocket Universe's arrangement six times over (TOYS,
  // in views.js): a redirect to the slash, the page with the bar on, their
  // files with the right types, a row under More, a tile and a card.
  const TOYS = [
    ['ripple-tank', 'Ripple Tank'], ['pinball-optics', 'Pinball Optics'], ['falling-sand', 'Falling Sand'],
    ['continental-drift', 'Continental Drift'], ['circuit-garden', 'Circuit Garden'], ['cellular-garden', 'Cellular Garden'],
  ];
  await check('each science toy is served with the bar, and found from More and the front page', async () => {
    const front = (await stranger.page('/')).html;
    const sheet = front.slice(front.indexOf('id="more-sheet"'), front.indexOf('</dialog>', front.indexOf('id="more-sheet"')));
    for (const [slug, name] of TOYS) {
      const bare = await stranger.page(`/${slug}?x=1`);
      assert.equal(bare.status, 301, `/${slug} should redirect`);
      assert.equal(bare.location, `/${slug}/?x=1`);
      const res = await stranger.page(`/${slug}/`);
      assert.equal(res.status, 200, `/${slug}/ is not served`);
      assert.ok(res.html.includes(`<title>${name} · Thievery</title>`), `/${slug}/: expected its title`);
      assert.ok(res.html.includes('class="site-bar"') && res.html.includes('href="/tokens.css'), `/${slug}/: no bar or tokens`);
      assert.ok(res.html.includes(`href="/${slug}/" aria-current="page"`), `/${slug}/: its row under More is not marked`);
      assert.ok(res.html.includes('id="play"'), `/${slug}/: no #play for the skip link to land on`);
      assert.ok(!/<script[^>]+src="https?:|<link(?![^>]*rel="canonical")[^>]+href="https?:/.test(res.html), `/${slug}/: loads something from elsewhere`);
      const sw = await fetch(`http://localhost:${PORT}/${slug}/sw.js`);
      assert.equal(sw.status, 200, `/${slug}/sw.js is missing`);
      assert.match(sw.headers.get('content-type') || '', /javascript/);
      const m = await fetch(`http://localhost:${PORT}/${slug}/manifest.webmanifest`);
      assert.equal(m.status, 200, `/${slug}/manifest.webmanifest is missing`);
      assert.ok(sheet.includes(`href="/${slug}/"`), `More does not list ${name}`);
      assert.equal(front.split(`href="/${slug}/"`).length - 1, 2, `expected ${name}'s row under More and its card`);
    }
  });

  // Every key the toys keep in the browser has to be on /privacy. Their keys
  // are built from a prefix in the games, so they are listed here by hand
  // from each game's README, and a test in each game's own project.
  const TOY_KEYS = [
    'rt-daily', 'rt-prefs', 'rt-tour',
    'po-levels', 'po-daily', 'po-last', 'po-sandbox', 'po-settings', 'po-tour', 'po-sound',
    'fs-daily', 'fs-saves', 'fs-settings', 'fs-tour',
    'cd-daily', 'cd-settings', 'cd-tour',
    'cg-done', 'cg-level', 'cg-daily-log', 'cg-best-streak', 'cg-sandbox', 'cg-seen', 'cg-val',
    'cl-daily', 'cl-done', 'cl-garden', 'cl-graph', 'cl-speed', 'cl-tour', 'cl-trails',
  ];
  await check('everything the science toys keep in the browser is listed on /privacy', async () => {
    const privacy = (await stranger.page('/privacy')).html;
    for (const key of TOY_KEYS) assert.ok(privacy.includes(`<code>${key}</code>`), `/privacy does not list ${key}`);
  });

  // How it works: plain pages anybody can read, listed in server/explainers.js
  // and nowhere else, so an unlisted slug is the 404 and not a half-made page.
  await check('the explainers are served, listed, and linked from the bar', async () => {
    const index = await stranger.page('/how-it-works');
    assert.equal(index.status, 200);
    assert.ok(index.html.includes('href="/how-it-works/gps"'), 'the index does not list the GPS explainer');
    assert.ok(index.html.includes('aria-current="page"') && index.html.includes('site-extra-compact'), 'the bar does not mark How it works');
    const gps = await stranger.page('/how-it-works/gps');
    assert.equal(gps.status, 200);
    assert.ok(gps.html.includes('<title>How GPS finds you · Thievery</title>'));
    assert.ok(gps.html.includes('og:image" content="https://thievery.co.uk/og/how-it-works-gps.jpg"'));
    for (const id of ['big-picture', 'shout', 'delay', 'trilateration', 'clock', 'einstein']) {
      assert.ok(gps.html.includes(`id="${id}"`), `chapter ${id} is missing, and the scene switches on it`);
    }
    const slash = await stranger.page('/how-it-works/');
    assert.equal(slash.status, 301);
    assert.equal(slash.location, '/how-it-works');
    assert.equal((await stranger.page('/how-it-works/_layout')).status, 404, 'the layout is not a page');
    assert.equal((await stranger.page('/how-it-works/nowhere')).status, 404);
    const home = await stranger.page('/about');
    assert.ok(home.html.includes('<a href="/how-it-works">How it works</a>'), 'the foot does not link How it works');
    // The front page lists it among the rooms, with a link of its own, since
    // the bar only has room for it on the widest screens.
    const door = await stranger.page('/');
    assert.ok(door.html.includes('<h3><a href="/how-it-works">How it works</a></h3>'), 'the front page does not list How it works');
    assert.ok(index.html.includes('class="menu-nav-link site-extra site-extra-compact" href="/how-it-works" aria-current="page"><svg') && index.html.includes('<span>How it works</span></a>'), 'the bar link has no name');
  });

  await check("every file an explainer page names is there", async () => {
    for (const file of ['/explainers.css', '/explainers/engine.js', '/explainers/index.js', '/explainers/shared/draw.js', '/explainers/shared/earth.js', '/explainers/shared/land.js', '/explainers/gps/globe.js', '/og/how-it-works.jpg']) {
      const res = await fetch(`http://localhost:${PORT}${file}`);
      assert.equal(res.status, 200, `${file} is missing`);
      await res.arrayBuffer();
    }
  });

  // Every listed explainer: its page, its scene and thumbnail, its share
  // picture, and a scene that names every chapter its page has. A chapter
  // renamed in one place and not the other is a chapter the scene ignores.
  await check('every listed explainer is whole', async () => {
    const { EXPLAINERS } = await import('../server/explainers.js');
    const index = await stranger.page('/how-it-works');
    for (const x of EXPLAINERS) {
      assert.ok(index.html.includes(`href="/how-it-works/${x.slug}"`), `the index does not list ${x.slug}`);
      const page = await stranger.page(`/how-it-works/${x.slug}`);
      assert.equal(page.status, 200, `${x.slug} did not load`);
      assert.ok(!page.html.includes('<!--') && !page.html.includes('{{'), `${x.slug} was served unfinished`);
      assert.ok(page.html.includes(`og/how-it-works-${x.slug}.jpg`), `${x.slug} names no share picture`);
      for (const file of [`/explainers/${x.slug}/scene.js`, x.thumb, `/og/how-it-works-${x.slug}.jpg`]) {
        const res = await fetch(`http://localhost:${PORT}${file}`);
        assert.equal(res.status, 200, `${file} is missing`);
        await res.arrayBuffer();
      }
      const ids = [...page.html.matchAll(/class="hiw-chapter" id="([a-z-]+)"/g)].map((m) => m[1]);
      assert.equal(ids.length, x.chapters, `${x.slug} says ${x.chapters} chapters but has ${ids.length}`);
      const scene = fs.readFileSync(path.join(__dirname, '..', 'public', 'explainers', x.slug, 'scene.js'), 'utf8');
      for (const id of ids) assert.ok(scene.includes(`'${id}'`) || scene.includes(`${id}:`), `${x.slug}'s scene never mentions chapter ${id}`);
    }
  });

  // Every explainer ends by pointing onwards: three picked by hand, and its
  // neighbours in its own section. A renamed slug must not leave a dead link.
  await check('every explainer points to three more, and its neighbours', async () => {
    const { EXPLAINERS, RELATED } = await import('../server/explainers.js');
    const slugs = new Set(EXPLAINERS.map((x) => x.slug));
    for (const [from, to] of Object.entries(RELATED)) {
      assert.ok(slugs.has(from), `RELATED names ${from}, which is not listed`);
      for (const s of to) {
        assert.ok(slugs.has(s), `${from} points to ${s}, which is not listed`);
        assert.notEqual(s, from, `${from} points to itself`);
      }
    }
    for (const x of EXPLAINERS) {
      assert.equal(RELATED[x.slug]?.length, 3, `${x.slug} has no three to read next`);
      const { html } = await stranger.page(`/how-it-works/${x.slug}`);
      assert.ok(html.includes('class="hiw-onward"'), `${x.slug} has no read-next block`);
      for (const s of RELATED[x.slug]) assert.ok(html.includes(`href="/how-it-works/${s}"`), `${x.slug} does not link to ${s}`);
      const siblings = EXPLAINERS.filter((e) => e.group === x.group);
      const i = siblings.indexOf(x);
      if (i > 0) assert.ok(html.includes(`rel="prev" href="/how-it-works/${siblings[i - 1].slug}"`), `${x.slug} has no link back to ${siblings[i - 1].slug}`);
      if (i < siblings.length - 1) assert.ok(html.includes(`rel="next" href="/how-it-works/${siblings[i + 1].slug}"`), `${x.slug} has no link on to ${siblings[i + 1].slug}`);
    }
    const index = await stranger.page('/how-it-works');
    assert.ok(index.html.includes('id="hiw-q"'), 'the index has no search box');
    assert.equal((index.html.match(/<li data-search="/g) || []).length, EXPLAINERS.length, 'not every card can be searched');
  });

  await check('the game page by its file name is sent to /cards', async () => {
    const res = await stranger.page('/cards.html');
    assert.equal(res.status, 301);
    assert.equal(res.location, '/cards');
  });

  // The views and the game page are annotated for whoever maintains them.
  // None of that is for the visitor, so none of it may reach a browser.
  await check('no page is served with its comments or its placeholders in it', async () => {
    for (const where of ['/', '/cards', '/cards/ABCD', '/flashcards', '/battle', '/switchhead', '/mindmaps', '/about', '/privacy', '/gerrymander/', '/lockup', '/how-it-works', '/how-it-works/gps', '/nowhere']) {
      const { html } = await stranger.page(where);
      assert.ok(!html.includes('<!--'), `${where} was served with a comment in it`);
      assert.ok(!html.includes('{{'), `${where} was served with a placeholder in it`);
    }
  });

  // The page a failed request is answered with has no address of its own, so
  // it is read the way the server reads it at boot and held to the same rule,
  // with the bar's way home on it, since a broken page is no place to strand
  // anybody.
  await check('the error page renders whole, with a way home', async () => {
    const { readView } = await import('../server/views.js');
    const html = readView('error.html');
    assert.ok(!html.includes('<!--') && !html.includes('{{'), 'the error page was rendered unfinished');
    assert.ok(html.includes('class="site-bar"') && html.includes('href="/cards"'), 'the error page has no way out');
  });

  await check('anything else under /cards goes back to the table', async () => {
    const res = await stranger.page('/cards/nonsense');
    assert.equal(res.status, 302);
    assert.match(res.location, /\/cards$/);
  });

  // Three generations of room link, all of which are in somebody's messages.
  await check('every older room link still lands at a table', async () => {
    const bare = await stranger.page('/ABCD');
    assert.equal(bare.status, 301, 'a link from before the game left the root');
    assert.match(bare.location, /\/cards\/ABCD$/);

    const query = await stranger.page('/?code=abcd');
    assert.equal(query.status, 301, 'a pre-move invite link should be sent on');
    assert.match(query.location, /\/cards\/ABCD$/);

    const named = await stranger.page('/logic/ABCD');
    assert.equal(named.status, 301, 'a link from the day it was called Logic');
    assert.match(named.location, /\/cards\/ABCD$/);

    const bareNamed = await stranger.page('/logic');
    assert.equal(bareNamed.status, 301);
    assert.match(bareNamed.location, /\/cards$/);
  });

  await check('the flashcards room is where it was', async () => {
    const res = await stranger.page('/flashcards');
    assert.equal(res.status, 200);
    assert.ok(res.html.includes('Open an account'));
  });

  await check('health still answers', async () => {
    assert.equal((await stranger.page('/health')).status, 200);
  });

  // --- the door ------------------------------------------------------------

  const alice = visitor();
  const bob = visitor();
  const carol = visitor();

  await check('an account can be opened at the front door', async () => {
    const body = ok(await alice.call('register', { method: 'POST', body: { username: 'alice', password: 'a-long-enough-password', displayName: 'Alice' } }), 'register');
    assert.equal(body.user.username, 'alice');
    assert.equal(body.play.rounds, 0, 'a new account has played nothing');
    assert.equal(body.collection.count, 0, 'a new account starts with no cards');
    assert.equal(body.mindmaps.count, 0, 'a new account starts with no mind maps');
  });

  await check('the menu is served once there is a cookie', async () => {
    const res = await alice.page('/');
    assert.ok(res.html.includes('menu-grid'), 'expected the menu');
    // One bar on every page, with every room on it and nothing left over.
    for (const room of ['/cards', '/flashcards', '/battle', '/switchhead', '/mindmaps']) {
      assert.ok(res.html.includes(`href="${room}"`), `the bar does not link to ${room}`);
    }
    assert.ok(!res.html.includes('<!--') && !res.html.includes('{{'), 'the menu was served unrendered');
    assert.ok(res.html.includes('href="/gerrymander/"'), 'the menu does not link to Gerrymander');
    assert.ok(res.html.includes('id="tile-lockup" href="/lockup"'), 'the menu does not link to Lockup');
    assert.ok(res.html.includes('id="tile-explainers" href="/how-it-works"'), 'the menu does not link to How it works');
    assert.ok(!res.html.includes('Open an account'), 'the door was served to a member');
  });

  // The hall leads with the table, kept dark, and a room code typed into it
  // is a plain GET to /?code=, which the site already sends on to the table.
  await check('the hall leads with the table and can join a room by code', async () => {
    const { html } = await alice.page('/');
    assert.ok(html.includes('class="menu-table" data-scheme="dark"'), 'the Thievery panel is not kept dark');
    assert.ok(/<form class="join-code" action="\/" method="get">[^]*?name="code"/.test(html), 'the hall has no room-code form');
    for (const id of ['rec-rounds', 'rec-people', 'rec-bots', 'rec-tables', 'menu-daily']) {
      assert.ok(html.includes(`id="${id}"`), `the hall has no #${id}`);
    }
    const res = await alice.page('/?code=abcd');
    assert.equal(res.status, 301);
    assert.equal(res.location, '/cards/ABCD');
  });

  await check('a post from another site is refused', async () => {
    const res = await alice.call('account', { method: 'POST', body: { displayName: 'Mallory' }, origin: 'https://not-thievery.example' });
    assert.equal(res.status, 403);
  });

  await check('the display name can be changed', async () => {
    const body = ok(await alice.call('account', { method: 'POST', body: { displayName: 'Alice at the table' } }), 'account');
    assert.equal(body.user.displayName, 'Alice at the table');
  });

  // Lockup is played in the browser, so its record is what the page reports:
  // a finished game and how many waves it saw off. The best is kept, a worse
  // game never lowers it, and a figure the game could not reach is refused.
  await check('a finished game of Lockup is added to the record', async () => {
    assert.equal(ok(await alice.call('me'), 'me').play.lockup.games, 0, 'a new account has played no Lockup');
    assert.equal(ok(await alice.call('lockup', { method: 'POST', body: { waves: 12, room: 'spiral', stopped: 140 } }), 'lockup').lockup.best, 12);
    const after = ok(await alice.call('lockup', { method: 'POST', body: { waves: 4, room: 'spiral', stopped: 20 } }), 'lockup').lockup;
    assert.deepEqual([after.games, after.wins, after.best, after.stopped, after.dailies], [2, 0, 12, 160, 0]);
    assert.deepEqual(after.rooms, { spiral: { games: 2, best: 12 } }, 'a worse game in a room does not lower its best');
    assert.equal(ok(await alice.call('lockup', { method: 'POST', body: { waves: 30, room: 'fork' } }), 'lockup').lockup.wins, 1, 'thirty waves is a win');
    const on = ok(await alice.call('lockup', { method: 'POST', body: { waves: 41, room: 'fork' } }), 'lockup').lockup;
    assert.deepEqual([on.wins, on.best, on.rooms.fork.best], [2, 41, 41], 'a game played on past thirty is a win and a best');
    assert.equal(ok(await alice.call('me'), 'me').play.lockup.best, 41, 'the menu is not told the best');
  });

  await check('Lockup refuses a figure the game could not reach, and a stranger', async () => {
    for (const waves of [1000, -1, 2.5, '12']) {
      assert.equal((await alice.call('lockup', { method: 'POST', body: { waves } })).status, 400, `waves ${JSON.stringify(waves)} was accepted`);
    }
    assert.equal((await alice.call('lockup', { method: 'POST', body: { waves: 5, room: 'cellar' } })).status, 400, 'a room that does not exist was accepted');
    assert.equal((await alice.call('lockup', { method: 'POST', body: { waves: 5, stopped: -3 } })).status, 400);
    assert.equal((await visitor().call('lockup', { method: 'POST', body: { waves: 5 } })).status, 401);
    assert.equal(ok(await alice.call('me'), 'me').play.lockup.games, 4, 'a refused figure was counted');
  });

  // The daily board is the one place a Lockup figure sits beside somebody
  // else's, so it is never taken on trust: the page sends its moves and the
  // server plays them back. The suite plays a short game with the same rules
  // file to have a real list of moves to send.
  await check("Lockup's daily board holds what the server played back, once a day", async () => {
    const vm = await import('node:vm');
    const file = path.join(__dirname, '..', 'public', 'lockup-rules.js');
    if (!globalThis.LockupRules) vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });
    const R = globalThis.LockupRules;
    const table = R.dailyTable();
    const g = R.newGame(table.seed, 'daily', table.room, table.stakes);
    while (g.phase === 'build' || g.phase === 'wave') {
      if (g.phase === 'build') {
        const i = g.hand.findIndex((c) => c && g.chips >= R.cost(c));
        const spot = [...R.map.near].find((k) => !g.grid[k]);
        if (i >= 0 && spot !== undefined && g.wave < 2) R.place(g, i, spot % R.COLS, Math.floor(spot / R.COLS));
        R.sendWave(g);
      }
      R.step(g, R.DT);
    }
    const waves = R.cleared(g), kept = R.VAULT_START - g.lost;

    const empty = ok(await visitor().call('lockup/daily'), 'the board, to a stranger');
    assert.deepEqual([empty.room, empty.board.length, empty.signedIn], [table.room, 0, false]);
    assert.equal((await visitor().call('lockup/daily', { method: 'POST', body: { moves: g.log } })).status, 401, 'a stranger got on the board');

    const forged = JSON.parse(JSON.stringify(g.log));
    forged.splice(1, 0, [0, 'p', 9, 0, 0]);
    assert.equal((await alice.call('lockup/daily', { method: 'POST', body: { moves: forged } })).status, 400, 'a list the rules refuse was put on the board');
    assert.equal((await alice.call('lockup/daily', { method: 'POST', body: { moves: 'thirty waves, honest' } })).status, 400);
    assert.equal(ok(await alice.call('lockup/daily'), 'the board').board.length, 0, 'a refused game is on the board');

    const before = ok(await alice.call('me'), 'me').play.lockup;
    const first = ok(await alice.call('lockup/daily', { method: 'POST', body: { moves: g.log } }), 'a real game');
    assert.equal(first.counted, true);
    assert.deepEqual(first.result, { waves, kept });
    assert.equal(first.board.length, 1);
    assert.deepEqual([first.board[0].waves, first.board[0].kept, first.board[0].you], [waves, kept, true]);
    const after = ok(await alice.call('me'), 'me').play.lockup;
    assert.deepEqual([after.games - before.games, after.dailies - before.dailies, after.stopped - before.stopped], [1, 1, g.stopped], 'a daily game is in the record as the server found it');

    // Only the first go of the day counts, and a second is not played back.
    const second = ok(await alice.call('lockup/daily', { method: 'POST', body: { moves: [] } }), 'a second go');
    assert.equal(second.counted, false);
    assert.equal(second.board[0].waves, waves);
    assert.equal(ok(await alice.call('me'), 'me').play.lockup.games, after.games);

    // Anybody may read the board, and nobody is told an account id by it.
    const seen = ok(await visitor().call('lockup/daily'), 'the board, to a stranger');
    assert.equal(seen.board.length, 1);
    assert.equal(seen.board[0].you, false);
    assert.deepEqual(Object.keys(seen.board[0]).sort(), ['kept', 'name', 'waves', 'you']);
  });

  await check('changing a password needs the old one', async () => {
    const res = await alice.call('account', { method: 'POST', body: { password: 'another-long-password', currentPassword: 'wrong' } });
    assert.equal(res.status, 403);
  });

  await check('signing out drops the session', async () => {
    const away = visitor();
    ok(await away.call('register', { method: 'POST', body: { username: 'transient', password: 'a-long-enough-password' } }), 'register');
    ok(await away.call('logout', { method: 'POST' }), 'logout');
    assert.equal((await away.call('me')).status, 401);
    assert.ok((await away.page('/')).html.includes('Open an account'), 'the door should be back');
  });

  await check('a member can close their own account, and only with proof', async () => {
    const leaving = visitor();
    ok(await leaving.call('register', { method: 'POST', body: { username: 'leaving', password: 'a-long-enough-password' } }), 'register');
    const wrongName = await leaving.call('account', { method: 'DELETE', body: { confirm: 'someone', currentPassword: 'a-long-enough-password' } });
    assert.equal(wrongName.status, 400, 'a username typed wrong should be refused');
    const wrongPass = await leaving.call('account', { method: 'DELETE', body: { confirm: 'leaving', currentPassword: 'not-it' } });
    assert.equal(wrongPass.status, 403, 'a wrong password should be refused, and not as a dead session');
    ok(await leaving.call('account', { method: 'DELETE', body: { confirm: 'Leaving', currentPassword: 'a-long-enough-password' } }), 'close');
    assert.equal((await leaving.call('me')).status, 401, 'the session should go with the account');
    const again = await visitor().call('login', { method: 'POST', body: { username: 'leaving', password: 'a-long-enough-password' } });
    assert.ok(again.status >= 400, 'a closed account should not sign in');
  });

  for (const [who, name] of [[bob, 'bob'], [carol, 'carol']]) {
    ok(await who.call('register', { method: 'POST', body: { username: name, password: 'a-long-enough-password' } }), `register ${name}`);
  }

  // --- the members panel ---------------------------------------------------

  const house = visitor();
  ok(await house.call('login', { method: 'POST', body: { username: 'house', password: 'the-house-always-wins' } }), 'admin login');

  await check('the admin account cannot close itself', async () => {
    const res = await house.call('account', { method: 'DELETE', body: { confirm: 'house', currentPassword: 'the-house-always-wins' } });
    assert.equal(res.status, 400);
    assert.equal((await house.call('me')).status, 200, 'the admin should still be signed in');
  });

  await check('the members panel does not exist for a member', async () => {
    assert.equal((await bob.call('admin/users')).status, 404);
    const target = ok(await house.call('admin/users'), 'overview').users.find((u) => u.username === 'carol');
    assert.equal((await bob.call('admin/users/' + target.id, { method: 'POST', body: { displayName: 'Taken' } })).status, 404);
  });

  await check('the admin can see every account from the hall', async () => {
    const { users } = ok(await house.call('admin/users'), 'overview');
    for (const name of ['alice', 'bob', 'carol', 'house']) assert.ok(users.some((u) => u.username === name), name + ' is missing');
    assert.ok(ok(await house.call('me'), 'me').user.admin, 'the menu is not told who the admin is');
  });

  await check("the admin saves a change to another member's account", async () => {
    const { users } = ok(await house.call('admin/users'), 'overview');
    const target = users.find((u) => u.username === 'transient');
    const body = ok(await house.call('admin/users/' + target.id, {
      method: 'POST',
      body: { displayName: 'Passing through', username: 'transit', note: 'renamed from the hall', password: 'a-fresh-long-password' },
    }), 'patch');
    assert.equal(body.account.displayName, 'Passing through');
    assert.equal(body.account.username, 'transit');
    assert.equal(body.account.note, 'renamed from the hall');
    // And it took: the new name and the new password open the account.
    const back = visitor();
    ok(await back.call('login', { method: 'POST', body: { username: 'transit', password: 'a-fresh-long-password' } }), 'login as renamed');
  });

  await check('a save the house refuses says why', async () => {
    const target = ok(await house.call('admin/users'), 'overview').users.find((u) => u.username === 'transit');
    const res = await house.call('admin/users/' + target.id, { method: 'POST', body: { username: 'alice' } });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /taken/);
  });

  await check('a suspended account cannot sign in, and a closed one is gone', async () => {
    const target = ok(await house.call('admin/users'), 'overview').users.find((u) => u.username === 'transit');
    ok(await house.call('admin/users/' + target.id, { method: 'POST', body: { disabled: true } }), 'suspend');
    const res = await visitor().call('login', { method: 'POST', body: { username: 'transit', password: 'a-fresh-long-password' } });
    assert.notEqual(res.status, 200, 'a suspended account signed in');
    const left = ok(await house.call('admin/users/' + target.id, { method: 'DELETE' }), 'delete').users;
    assert.ok(!left.some((u) => u.id === target.id), 'the account is still listed');
  });

  async function openAccount(name) {
    const who = visitor();
    ok(await who.call('register', { method: 'POST', body: { username: name, password: 'a-long-enough-password' } }), `register ${name}`);
    return who;
  }

  // Everybody who ends up sitting down at a table. The ledger should hold a
  // row for each of them and for nobody else — not for the account that only
  // ever registered, and not for the stranger who plays without one.
  const played = [alice, bob, carol];

  // --- a round, counted ----------------------------------------------------

  const players = [
    new Client('alice', alice.cookie),
    new Client('bob', bob.cookie),
    new Client('carol', carol.cookie),
  ];
  let winners = [];

  await check('three signed-in players play a round out', async () => {
    for (const c of players) await c.connect();
    players[0].send({ type: 'create', name: 'Alice' });
    await players[0].waitFor((s) => !!s.room, 'a room');
    const code = players[0].state.room.code;
    players[1].send({ type: 'join', code, name: 'Bob' });
    players[2].send({ type: 'join', code, name: 'Carol' });
    for (const c of players) await c.waitFor((s) => s.room.players.length === 3, 'everybody seated');
    players[0].send({ type: 'lobby:seats', seats: 3 });
    for (const c of players) await c.waitFor((s) => s.room.seats === 3, 'three hands');
    players[0].send({ type: 'lobby:start' });
    await lockAll(players);
    const game = await playItOut(players);
    winners = game.result.winners;
    assert.ok(winners.length, 'a round should end with a winner');
  });

  await check('the round lands on every account at the table', async () => {
    for (const [who, client] of [[alice, players[0]], [bob, players[1]], [carol, players[2]]]) {
      const { play } = ok(await who.call('me'), `me for ${client.label}`);
      assert.equal(play.rounds, 1, `${client.label} should have one round`);
      assert.equal(play.tables, 1, `${client.label} should have sat at one table`);
      assert.equal(play.versus, 1, `${client.label} played against people`);
      const won = winners.includes(client.you.seat) ? 1 : 0;
      assert.equal(play.wins, won, `${client.label} should have ${won} win`);
      assert.equal(play.versusWins, won);
      assert.equal(play.best, won, 'the best run is the win, or nothing');
      assert.equal(play.rate, won, 'one round means the rate is the win');
    }
  });

  await check('a second round at the same table is not a second table', async () => {
    players[0].send({ type: 'newRound' });
    await lockAll(players);
    await playItOut(players);
    const { play } = ok(await alice.call('me'), 'me');
    assert.equal(play.rounds, 2, 'two rounds');
    assert.equal(play.tables, 1, 'still one table');
  });

  await check('the rounds are filed under the kind of game they were', async () => {
    const { play } = ok(await alice.call('me'), 'me');
    assert.equal(play.rounds, 2);
    assert.equal(play.seats['3'].rounds, 2, 'both rounds were three-handed');
    assert.equal(play.seats['4'].rounds, 0);
    assert.equal(play.plain.rounds, 2, 'three hands are dealt no power-ups');
    assert.equal(play.powered.rounds, 0);
    assert.equal(play.teams.rounds, 0, 'three hands cannot be partnerships');
    assert.equal(play.shared.rounds, 0, 'three people at three hands share nothing');
    assert.equal(play.attributed, play.rounds, 'every round should be accounted for');
  });

  await check('partnerships and a shared hand are counted as such', async () => {
    for (const c of players) c.close();
    // Five people at four hands: the fifth shares the first hand, which is
    // the only way `shared` can ever be true.
    const folk = [alice, bob, carol, await openAccount('dan'), await openAccount('erin')];
    played.push(folk[3], folk[4]);
    const table = folk.map((who, i) => new Client(`p${i}`, who.cookie));
    for (const c of table) await c.connect();

    table[0].send({ type: 'create', name: 'Alice' });
    await table[0].waitFor((s) => !!s.room, 'a room');
    const code = table[0].state.room.code;
    for (let i = 1; i < table.length; i++) table[i].send({ type: 'join', code, name: `P${i}` });
    for (const c of table) await c.waitFor((s) => s.room.players.length === 5, 'everybody seated');

    table[0].send({ type: 'lobby:seats', seats: 4 });
    await table[0].waitFor((s) => s.room.seats === 4, 'four hands');
    table[0].send({ type: 'lobby:teams', teams: true });
    for (const c of table) await c.waitFor((s) => s.room.teams === true, 'partnerships');

    table[0].send({ type: 'lobby:start' });
    await lockAll(table);
    const game = await playItOut(table);
    assert.equal(game.teams, true, 'the round should have been played as partnerships');
    for (const c of table) c.close();

    const { play } = ok(await alice.call('me'), 'me');
    assert.equal(play.rounds, 3);
    assert.equal(play.seats['4'].rounds, 1, 'the four-hand round should be filed under four');
    assert.equal(play.seats['3'].rounds, 2, 'and the three-hand ones left alone');
    assert.equal(play.teams.rounds, 1, 'it was a partnership round');
    assert.equal(play.powered.rounds, 0, 'four hands are dealt no power-ups');
    assert.equal(play.attributed, 3);

    // Two people sat at the first hand, and Alice was one of them.
    assert.equal(play.shared.rounds, 1, 'her hand was shared for exactly one round');
    const solo = ok(await carol.call('me'), 'me').play;
    assert.equal(solo.shared.rounds, 0, 'a hand of her own is not a shared one');
    assert.equal(solo.seats['4'].rounds, 1);
  });

  await check('a stranger sits down and is written nowhere', async () => {
    const anon = new Client('anon');
    await anon.connect();
    anon.send({ type: 'create', name: 'Nobody' });
    await anon.waitFor((s) => !!s.room, 'a room');
    anon.send({ type: 'lobby:seats', seats: 3 });
    await anon.waitFor((s) => s.room.seats === 3, 'three hands');
    // Two hands to the house, so one person could play the round out.
    for (const seat of [1, 2]) anon.send({ type: 'lobby:bot', seat });
    await anon.waitFor((s) => s.room.players.filter((p) => p.bot).length === 2, 'two bots');
    anon.send({ type: 'lobby:start' });
    await anon.waitFor((s) => s.game && s.game.phase === 'arrange', 'the deal');
    anon.close();

    const me = ok(await alice.call('me'), 'me');
    // Whatever the rounds above added up to, rather than a number written
    // here that a new check further up would quietly falsify.
    const shelf = await shelfWhen((d) => d.stats?.[me.user.id]?.rounds === me.play.rounds, 'catch up with the rounds played');

    const expected = [];
    for (const who of played) expected.push(ok(await who.call('me'), 'me').user.id);
    assert.deepEqual(
      Object.keys(shelf.stats).sort(),
      [...new Set(expected)].sort(),
      'the ledger should hold a row for everybody who sat down and for nobody else'
    );
  });

  await check('the record survives a restart', async () => {
    for (const c of players) c.close();
    const before = ok(await alice.call('me'), 'me').play;
    child.kill();
    await new Promise((r) => child.once('exit', r));
    await startServer();
    const after = ok(await alice.call('me'), 'me').play;
    assert.deepEqual(after, before, 'the lifetime record changed over a restart');
  });

  // The modes were added after the record existed, so there are rows out
  // there written before any of them. Losing somebody's totals to a field
  // that was not there yet would be exactly the kind of quiet damage the
  // never-overwrite rule exists to prevent.
  await check('a record from before the modes is filled in, not replaced', async () => {
    const me = ok(await alice.call('me'), 'me');
    child.kill();
    await new Promise((r) => child.once('exit', r));

    const file = path.join(DATA_DIR, 'flashcards.json');
    const shelf = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Put her row back into the shape it had before there were modes.
    const old = { ...shelf.stats[me.user.id] };
    delete old.seats;
    delete old.teams;
    delete old.shared;
    shelf.stats[me.user.id] = old;
    fs.writeFileSync(file, JSON.stringify(shelf), 'utf8');

    await startServer();
    const { play } = ok(await alice.call('me'), 'me');
    assert.equal(play.rounds, me.play.rounds, 'the total was lost');
    assert.equal(play.wins, me.play.wins, 'the wins were lost');
    assert.equal(play.best, me.play.best);
    assert.equal(play.tables, me.play.tables);
    // The rows come back at nought, which is true: those rounds were played,
    // they were simply not counted this way at the time.
    assert.equal(play.seats['3'].rounds, 0);
    assert.equal(play.teams.rounds, 0);
    assert.equal(play.attributed, 0, 'none of them can be filed under a size');
    assert.equal(play.rounds - play.attributed, me.play.rounds, 'and the page is told how many');
  });

  console.log(`\n${checks} checks passed.`);
}

// Clearing up is not a check. The server is waited for before its data is
// taken away, because one killed in the middle of a save can still be writing
// into the directory while it is being removed (ENOTEMPTY, on a busy CI
// runner); and a directory that will not go is left in the temp folder with a
// word to say so, rather than failing a run whose checks all passed.
async function tidyUp() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const gone = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 3000))]);
  }
  try {
    fs.rmSync(DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (err) {
    console.warn(`(could not remove ${DATA_DIR}: ${err.code || err.message})`);
  }
}

run()
  .then(async () => {
    await tidyUp();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('\nFAILED:', err.message);
    await tidyUp();
    process.exit(1);
  });
