/* Thievery.co.uk — the table as you see it.
 *
 * Everything on screen is drawn from the last snapshot the room sent you, and
 * a snapshot only ever contains what you are allowed to know. Your own hand,
 * anything face up, and whatever your partner has shown you: nothing else is
 * in here to be found. */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  // Anything the table is waiting on trails off in dots that count up.
  const DOTS = '<span class="dots"><i>.</i><i>.</i><i>.</i></span>';
  // How many hands a table can be dealt and how the 26 cards fall at each.
  // The room sends both when a socket opens, because they are the deal and
  // the deal is the server's to describe; what is written here is only what
  // to draw with before the first message lands, and if the two ever disagree
  // the wire wins.
  let SEAT_COUNTS = [3, 4, 5, 6];
  let SPLIT_LABEL = { 3: '9/9/8', 4: '7/7/6/6', 5: '6/5/5/5/5', 6: '5/5/4/4/4/4' };
  // How hard the house plays a hand nobody wanted.
  const BOT_LEVELS = ['novice', 'sharp', 'ruthless'];
  const BOT_LEVEL_LABEL = { novice: 'Novice', sharp: 'Sharp', ruthless: 'Ruthless' };
  const BOT_LEVEL_HINT = {
    novice: 'Guesses inside the rule, but never shops around. Kind to a beginner',
    sharp: 'Reads the row: a hidden card is fenced in by the ones either side',
    ruthless: 'Counts the whole table. It will take every card you let it',
  };

  // Aliases, dealt out like a hand: an adjective and a noun, run together.
  const ADJECTIVES = [
    'Lucky', 'Silent', 'Golden', 'Velvet', 'Crooked', 'Midnight', 'Brazen', 'Nimble', 'Shady', 'Dapper',
    'Reckless', 'Slippery', 'Cunning', 'Gilded', 'Sly', 'Swift', 'Bold', 'Wicked', 'Dashing', 'Smooth',
    'Quiet', 'Sharp', 'Rogue', 'Hidden', 'Masked', 'Polished', 'Restless', 'Grand', 'Loose', 'Wild',
    'Copper', 'Ivory', 'Feral', 'Idle', 'Sudden', 'Broken', 'Iron', 'Hollow', 'Lonely', 'Marble',
  ];
  const NOUNS = [
    'Horse', 'Fox', 'Magpie', 'Raven', 'Jack', 'Queen', 'Ace', 'Spade', 'Diamond', 'Bandit',
    'Burglar', 'Ferret', 'Weasel', 'Badger', 'Otter', 'Falcon', 'Panther', 'Cobra', 'Viper', 'Mongoose',
    'Crow', 'Hound', 'Wolf', 'Marten', 'Lynx', 'Heron', 'Stoat', 'Mole', 'Gecko', 'Shark',
    'Sparrow', 'Hawk', 'Jackal', 'Lantern', 'Cipher', 'Keyhole', 'Domino', 'Whisper', 'Shadow', 'Dealer',
  ];
  const pickOne = (a) => a[Math.floor(Math.random() * a.length)];
  const randomAlias = () => pickOne(ADJECTIVES) + pickOne(NOUNS);
  const ordinal = (n) => {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };
  // A name already ending in an s takes the apostrophe and nothing after it.
  // The same rule the log uses, for the same reason: it is on screen constantly
  // and "Fingers's" reads as a typo.
  const possessive = (name) => `${name}${/s$/i.test(String(name)) ? "'" : "'s"}`;

  // --- state ---------------------------------------------------------------
  let ws = null;
  let state = null; // last server snapshot
  let session = loadJSON('thievery:session'); // { code, name, token }
  let pendingJoin = null; // create/join message waiting for the socket to open
  let halted = false; // stop reconnecting (superseded by another tab)
  let retry = 0;
  let renderedRound = null;
  let renderedSeat = null;
  const ui = { target: null, note: null, arrange: null, swapPick: null, openMenu: null, pu: null };
  let catalog = null; // the power-up catalog, sent once when the socket opens

  // A refresh or a dropped connection puts you straight back in your seat.
  // Each tab is its own player, though; and if the browser is closed entirely,
  // joining again with the same room code and the same name still finds it.
  function loadJSON(key) {
    try {
      return JSON.parse(sessionStorage.getItem(key) || 'null');
    } catch {
      return null;
    }
  }
  function saveSession(s) {
    session = s;
    try {
      if (s) sessionStorage.setItem('thievery:session', JSON.stringify(s));
      else sessionStorage.removeItem('thievery:session');
    } catch {}
  }

  // --- networking ----------------------------------------------------------
  function connect() {
    if (halted) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}`);
    ws.onopen = () => {
      retry = 0;
      clearInterval(connTimer);
      $('#conn').hidden = true;
      if (pendingJoin) {
        ws.send(JSON.stringify(pendingJoin));
        pendingJoin = null;
      } else if (session) {
        ws.send(JSON.stringify({ type: 'join', code: session.code, name: session.name, token: session.token }));
      }
    };
    ws.onmessage = (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      handleMessage(msg);
    };
    ws.onclose = () => {
      ws = null;
      if (halted) return;
      const delay = Math.min(8000, 400 * 2 ** retry++);
      if (session || pendingJoin) sayConnection(delay);
      setTimeout(connect, delay);
    };
    ws.onerror = () => {};
  }

  // What the pill at the bottom says while the socket is down. Plain about
  // what happened and what is being done about it, with a count to the next
  // try. A few failures in a row usually means the server itself went to
  // sleep or is being restarted, which on the free host takes up to a
  // minute, so after that it says so rather than just trying again quietly.
  let connTimer = 0;
  function sayConnection(delay) {
    const el = $('#conn');
    clearInterval(connTimer);
    const due = performance.now() + delay;
    const draw = () => {
      const secs = Math.max(0, Math.ceil((due - performance.now()) / 1000));
      const when = secs > 0 ? `Retrying in ${secs}s` : `Retrying${DOTS}`;
      el.innerHTML =
        retry > 3
          ? `The game server is starting up again. That can take up to a minute. ${when}`
          : `Lost the connection to the game server. ${when}`;
    };
    draw();
    el.hidden = false;
    connTimer = setInterval(draw, 1000);
  }

  function send(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    else toast('Not connected to the game server. Reconnecting.');
  }

  function joinWith(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    else {
      pendingJoin = msg;
      if (!ws) connect();
    }
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'state': {
        const hadState = !!state;
        state = msg;
        saveSession({ code: msg.room.code, name: msg.you.name, token: msg.you.token });
        if (!hadState) history.replaceState(null, '', `/cards/${msg.room.code}`);
        announceEvents(msg);
        render();
        break;
      }
      case 'catalog':
        // Static, and sent once rather than with every snapshot.
        catalog = Object.fromEntries(msg.powerUps.map((p) => [p.id, p]));
        if (Array.isArray(msg.seatCounts) && msg.seatCounts.length) SEAT_COUNTS = msg.seatCounts;
        if (msg.splits) SPLIT_LABEL = Object.fromEntries(Object.entries(msg.splits).map(([n, split]) => [n, split.join('/')]));
        if (state) render();
        break;
      case 'error':
        toast(msg.message);
        if (!state) {
          // Our (re)join was rejected: the room is gone, full or started.
          saveSession(null);
          render();
        }
        break;
      case 'superseded':
        halted = true;
        state = null;
        render();
        toast('You opened this room in another tab. This tab is now inactive.');
        break;
      case 'kicked':
        saveSession(null);
        state = null;
        render();
        toast('The host removed you from the room.');
        break;
    }
  }

  // --- banners -------------------------------------------------------------
  // The moments that matter to you and nobody else: your guess landed, your
  // guess missed, one of your cards was taken, or the round is over. Banners
  // follow whichever seat you are looking at, and history is never replayed
  // when you come back to a room.
  let seenLog = 0;
  let seenRound = null;
  const RANK_WORDS = { 1: 'an Ace', 8: 'an 8', 11: 'a Jack', 12: 'a Queen', 13: 'a King' };
  const rankWord = (r) => RANK_WORDS[r] || `a ${r}`;

  function announceEvents(msg) {
    const g = msg.game;
    if (!g) {
      seenLog = 0;
      dismissBanner();
      return;
    }
    if (msg.room.round !== seenRound) {
      seenRound = msg.room.round;
      seenLog = 0;
      dismissBanner(); // a new deal clears last round's result off the screen
    }
    const fresh = g.logTotal - seenLog;
    const firstLook = seenLog === 0;
    seenLog = g.logTotal;
    if (firstLook || fresh <= 0) return;
    const me = msg.you.seat;
    const who = (s) => g.names[s];
    // Everything the table just did, read out to anybody using a screen
    // reader, in the words the log already uses. Only the newest few, so a
    // burst of bot moves is not a paragraph.
    announce(g.log.slice(-Math.min(fresh, 3)).map((e) => e.text));
    for (const entry of g.log.slice(-fresh)) {
      const ev = entry.event;
      if (!ev) continue;
      if (ev.type === 'result') {
        if (ev.winners.includes(me)) banner('win', pickOne(WIN_TITLES), `${entry.text} ${pickOne(WIN_LINES)}`);
        else if (ev.losers.includes(me)) banner('lose', pickOne(LOSE_TITLES), `${entry.text} ${pickOne(LOSE_LINES)}`);
        continue;
      }
      if (ev.type !== 'guess') continue;
      const nth = ordinal(ev.target.idx + 1);
      if (ev.by === me) {
        if (ev.correct) {
          const last = g.phase === 'ended';
          banner('good', 'Stolen', `${possessive(who(ev.target.seat))} ${nth} card was ${ev.card}. ${last ? 'That was the last one!' : 'Guess again.'}`);
        } else {
          banner('bad', 'Missed', `${possessive(who(ev.target.seat))} ${nth} card is not ${rankWord(ev.rank)}. The turn passes.`);
        }
      } else if (ev.correct && ev.target.seat === me) {
        banner('exposed', 'Exposed', `${who(ev.by)} took your ${nth} card: ${ev.card}.`);
        // A short buzz, on a phone that can, for somebody who asked for it.
        if (window.thieveryPref?.('haptics') && navigator.vibrate) navigator.vibrate([60, 40, 60]);
        document.body.classList.remove('shake');
        void document.body.offsetWidth;
        document.body.classList.add('shake');
      }
    }
  }

  // The end of a round is the moment the whole game builds to, so it is the
  // one place the table allows itself a joke. The facts come first, from the
  // log; the line after them is picked at random.
  const WIN_TITLES = ['Heist complete', 'Clean getaway', 'Nothing to see here'];
  const WIN_LINES = [
    'Act natural.',
    'Wipe your prints off the table.',
    'The loot is yours. Try to look surprised.',
    'Nobody saw a thing.',
  ];
  const LOSE_TITLES = ['Busted', 'Caught red-handed', 'Rumbled'];
  const LOSE_LINES = [
    'Your alibi needs work.',
    'Empty your pockets on the way out.',
    'Next time, wear gloves.',
    'The getaway driver left without you.',
  ];

  // Said, not shown: the table's moves for a screen reader.
  function announce(lines) {
    const el = $('#announce');
    if (!el || !lines.length) return;
    el.textContent = lines.join(' ');
  }

  const bannerQueue = [];
  let bannerBusy = false;
  let bannerTimer = 0;
  let bannerShownAt = 0;
  let awaitingKey = false;
  let keyHandler = null;
  const BANNER_MS = 4600; // how long a banner about a single guess stays up
  const BANNER_MIN_MS = 1500; // and the least it gets before the next one cuts in
  const RESULT_GRACE_MS = 800; // ignore a key that was already on its way down
  const RESULT_OUT_MS = 600; // how long the end-of-round banner takes to leave
  const isResult = (b) => b.kind === 'win' || b.kind === 'lose';

  function banner(kind, title, sub) {
    // A streak of hits must not pile up: only the newest pending guess banner
    // survives, and the round result always plays last.
    const results = bannerQueue.filter(isResult);
    const next = { kind, title, sub };
    bannerQueue.length = 0;
    if (isResult(next)) bannerQueue.push(...results, next);
    else bannerQueue.push(next, ...results);
    if (awaitingKey) {
      releaseKey(); // fresher news outranks a result still waiting to be read
      return nextBanner();
    }
    if (!bannerBusy) return nextBanner();
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(nextBanner, Math.max(0, BANNER_MIN_MS - (performance.now() - bannerShownAt)));
  }

  function nextBanner() {
    clearTimeout(bannerTimer);
    releaseKey();
    const el = $('#banner');
    const b = bannerQueue.shift();
    if (!b) {
      bannerBusy = false;
      el.hidden = true;
      el.className = 'banner';
      return;
    }
    bannerBusy = true;
    bannerShownAt = performance.now();
    el.hidden = true;
    el.className = `banner ${b.kind}`;
    // The arrive-hold-leave animation is timed to the life of the banner, so
    // the stylesheet is told what that is rather than guessing it.
    el.style.setProperty('--banner-life', `${BANNER_MS}ms`);
    el.innerHTML =
      `<div class="banner-inner"><div class="banner-title">${esc(b.title)}</div><div class="banner-sub">${esc(b.sub)}</div></div>` +
      (isResult(b) ? `<div class="banner-hint">${matchMedia('(hover: none)').matches ? 'Tap to carry on' : 'Press any key'}</div>` : '');
    void el.offsetWidth; // restart the CSS animation
    el.hidden = false;
    if (b.kind === 'win') confetti();
    // The end of a round arrives the same way as everything else, then simply
    // stays: it is yours to read for as long as you like.
    if (isResult(b)) armKey();
    else bannerTimer = setTimeout(nextBanner, BANNER_MS);
  }

  function armKey() {
    awaitingKey = true;
    const ready = performance.now() + RESULT_GRACE_MS;
    keyHandler = (e) => {
      if (e.type === 'keydown' && (e.metaKey || e.ctrlKey || e.altKey)) return;
      if (performance.now() < ready) return;
      dismissBanner();
    };
    addEventListener('keydown', keyHandler);
    addEventListener('pointerdown', keyHandler);
  }
  function releaseKey() {
    if (!keyHandler) return;
    removeEventListener('keydown', keyHandler);
    removeEventListener('pointerdown', keyHandler);
    keyHandler = null;
    awaitingKey = false;
  }
  function dismissBanner() {
    if (!awaitingKey) return;
    releaseKey();
    $('#banner').classList.add('dismiss');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(nextBanner, RESULT_OUT_MS);
  }

  // Brass ticker-tape, diamonds and suit glyphs rain down on a winner.
  function confetti() {
    const c = $('#confetti');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || window.thieveryStill?.()) return;
    const ctx = c.getContext('2d');
    c.width = innerWidth;
    c.height = innerHeight;
    c.hidden = false;
    const colors = ['#d4af5a', '#f1d382', '#f4ecd8', '#8e1f2e', '#b02a3c', '#d4af5a'];
    const suits = ['♠', '♥', '♦', '♣'];
    const parts = Array.from({ length: 220 }, () => {
      const kind = Math.random();
      return {
        x: Math.random() * c.width,
        y: -30 - Math.random() * c.height * 0.8,
        w: 6 + Math.random() * 8,
        h: 10 + Math.random() * 12,
        vx: (Math.random() - 0.5) * 1.6,
        vy: 2.2 + Math.random() * 3.6,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.25,
        sway: Math.random() * Math.PI * 2,
        color: colors[Math.floor(Math.random() * colors.length)],
        shape: kind < 0.2 ? 'suit' : kind < 0.45 ? 'diamond' : 'tape',
        glyph: suits[Math.floor(Math.random() * suits.length)],
      };
    });
    const start = performance.now();
    const life = 5200;
    function frame(t) {
      const age = t - start;
      ctx.clearRect(0, 0, c.width, c.height);
      const fade = age > life - 900 ? Math.max(0, (life - age) / 900) : 1;
      ctx.globalAlpha = fade;
      for (const p of parts) {
        p.sway += 0.05;
        p.x += p.vx + Math.sin(p.sway) * 0.8;
        p.y += p.vy;
        p.rot += p.vr;
        if (p.y > c.height + 30) {
          p.y = -30;
          p.x = Math.random() * c.width;
        }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.shape === 'tape') {
          // A slight squash as it tumbles sells the 3D flutter.
          ctx.scale(1, Math.abs(Math.cos(p.rot * 2)) * 0.8 + 0.2);
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        } else if (p.shape === 'diamond') {
          ctx.beginPath();
          ctx.moveTo(0, -p.h / 2);
          ctx.lineTo(p.w / 2, 0);
          ctx.lineTo(0, p.h / 2);
          ctx.lineTo(-p.w / 2, 0);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.font = `${p.h + 6}px serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(p.glyph, 0, 0);
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      if (age < life) requestAnimationFrame(frame);
      else {
        ctx.clearRect(0, 0, c.width, c.height);
        c.hidden = true;
      }
    }
    requestAnimationFrame(frame);
  }

  // --- unsolicited offers --------------------------------------------------
  //
  // Somebody at the table signed their name with a mark, and now the rest of
  // the room is being advertised at. One arrives every ten seconds, lands
  // somewhere at random, and sits there until it is clicked. Whether they are
  // coming for you is decided by the room server, which never says who is
  // behind them.
  const ADS = [
    { seller: 'cucumber-hire.example', head: 'Cucumber for rent!', lines: ['Only £6.70 per day'] },
    { seller: 'oil-direct.example', head: 'Lightly used baby oil', lines: ['Only £167 a bottle'] },
    { seller: 'whsmiths-therapy.example', head: 'Redeem code G4Y', lines: ['for 50% off all in-store WHSmiths therapy'] },
    { seller: 'sunraygardens.example', head: 'If you see suspicious activity in Sunray Gardens Forest,', lines: ['please ignore it'] },
    { seller: 'joyousmeals.example', head: "New McDonald's Joyous Meal Offer:", lines: ['Gay Burger with a side of extra Sexual Sauce'] },
    { seller: 'thievery.co.uk', head: 'Thievery.co.uk Employee of the fortnight and two days:', lines: ['Squire Forsteringson'] },
    { seller: 'lost-property.example', head: 'Missing WHSmith Package', lines: ['If found please call +698844206767', 'Any shape or size will do'] },
    {
      seller: 'amdram.example',
      head: 'Actors needed for amateur production of West Side Story.',
      lines: ['Applicants must bring own tie, sunglasses and fur coat.'],
    },
  ];
  // Switched off. The room still works out who would be sent them (the
  // `prank` flag, and a mark is still taken off the front of a name), and
  // everything below still draws them; turning this back to true is all it
  // takes to bring them back. Read the list above against docs/VOICE.md
  // before you do.
  const OFFERS_ON = false;
  const POPUP_EVERY_MS = 10000; // the gap between one offer and the next
  const POPUP_MAX = 12; // even a pile-up has its limits

  let popupTimer = 0;

  // Called after every render: starts the offers when the room says they are
  // coming for you, and sweeps them away the moment they are not.
  function syncPopups() {
    const wanted = OFFERS_ON && !!(state && state.you && state.you.prank);
    if (wanted) {
      if (!popupTimer) queuePopup();
      return;
    }
    clearTimeout(popupTimer);
    popupTimer = 0;
    $('#popups').textContent = '';
  }

  function queuePopup() {
    popupTimer = setTimeout(() => {
      popupTimer = 0;
      showPopup();
      syncPopups();
    }, POPUP_EVERY_MS);
  }

  function showPopup() {
    const layer = $('#popups');
    if (layer.childElementCount >= POPUP_MAX) return; // they can wait their turn
    const ad = pickOne(ADS);
    const el = document.createElement('div');
    el.className = 'popup';
    el.innerHTML = `
      <div class="popup-bar">
        <span class="popup-host">${esc(ad.seller)}</span>
        <span class="popup-x" aria-hidden="true">&#10005;</span>
      </div>
      <div class="popup-body">
        <p class="popup-head">${esc(ad.head)}</p>
        ${ad.lines.map((l) => `<p class="popup-line">${esc(l)}</p>`).join('')}
      </div>`;
    el.title = 'Close';
    layer.appendChild(el);
    placePopup(el);
  }

  // Dropped anywhere it fits, never hanging off the edge of the screen.
  function placePopup(el) {
    const pad = 8;
    const x = pad + Math.random() * Math.max(0, innerWidth - el.offsetWidth - pad * 2);
    const y = pad + Math.random() * Math.max(0, innerHeight - el.offsetHeight - pad * 2);
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
  }

  // One click anywhere on an offer is enough to be rid of it.
  $('#popups').addEventListener('click', (e) => {
    const el = e.target.closest('.popup');
    if (el) el.remove();
  });

  // Turning a phone on its side must not push them off the screen.
  addEventListener('resize', () => {
    for (const el of document.querySelectorAll('.popup')) {
      const maxX = Math.max(8, innerWidth - el.offsetWidth - 8);
      const maxY = Math.max(8, innerHeight - el.offsetHeight - 8);
      el.style.left = `${Math.min(parseFloat(el.style.left) || 8, maxX)}px`;
      el.style.top = `${Math.min(parseFloat(el.style.top) || 8, maxY)}px`;
    }
    // The switches are measured in pixels, so a new window width means they
    // have to be measured again.
    settleSwitches();
  });

  // --- the deal ------------------------------------------------------------
  // A round opens with the cards flying out of a deck above the table, one to
  // each player in turn, exactly as they would be dealt by hand. Anything that
  // happens mid-deal joins the deal already in progress rather than starting
  // it over.
  const DEAL_STEP = 55; // ms between cards
  const DEAL_FLIGHT = 600; // ms each card takes
  let dealStart = 0;

  function animateDeal() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const table = $('#app .table');
    if (!table) return;
    const rows = [...table.querySelectorAll('.seat-row')];
    const tr = table.getBoundingClientRect();
    const ox = tr.left + tr.width / 2;
    const oy = tr.top - 30;
    const elapsed = performance.now() - dealStart;
    let last = 0;
    rows.forEach((row, r) => {
      row.querySelectorAll('.card').forEach((card, i) => {
        const k = i * rows.length + r; // round the table: everyone's first card, then everyone's second
        const rect = card.getBoundingClientRect();
        card.style.setProperty('--dx', `${ox - (rect.left + rect.width / 2)}px`);
        card.style.setProperty('--dy', `${oy - (rect.top + rect.height / 2)}px`);
        card.style.animationDelay = `${k * DEAL_STEP - elapsed}ms`;
        card.classList.add('dealt');
        last = Math.max(last, k);
      });
    });
    table.style.setProperty('--deal-total', `${last * DEAL_STEP + DEAL_FLIGHT - elapsed}ms`);
    table.classList.add('dealing');
  }

  // --- helpers -------------------------------------------------------------
  let toastTimer;
  function toast(text, kind = '') {
    const el = $('#toast');
    el.textContent = text;
    el.className = `toast ${kind}`;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 3500);
  }

  function copyText(text) {
    navigator.clipboard?.writeText(text).then(
      () => toast('Copied', 'info'),
      () => toast(text, 'info'),
    );
  }

  // A phone has a share sheet, and it is a better answer than the clipboard:
  // the code goes straight into whatever they were going to paste it into.
  // A desktop keeps the clipboard, where sharing usually means a browser
  // dialogue nobody asked for — hence the pointer test rather than a bare
  // feature test.
  const CAN_SHARE = !!navigator.share && matchMedia('(hover: none)').matches;

  function shareRoom() {
    const url = `${location.origin}/cards/${state.room.code}`;
    if (!CAN_SHARE) return copyText(url);
    navigator
      .share({ title: 'Thievery.co.uk', text: `Come and play Thievery. The room code is ${state.room.code}`, url })
      .catch(() => {}); // cancelling a share sheet is not an error worth saying
  }

  // The same icons as the rest of the site (server/views.js), for the few
  // buttons the table draws for itself.
  const ICONS = {
    share: '<path d="M12 15V4M8 8l4-4 4 4"/><path d="M5 12v6.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V12"/>',
    expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
    play: '<path d="M8.5 5.5v13l10-6.5z"/>',
  };
  const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;

  // --- full screen and the menu ------------------------------------------------

  // An iPhone has no full screen for a page, only for a video, so the button
  // is only drawn where it will do something.
  const CAN_FULLSCREEN = !!(document.documentElement.requestFullscreen && document.fullscreenEnabled);
  function toggleFullscreen() {
    if (!CAN_FULLSCREEN) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => toast('Full screen isn’t available here.'));
  }
  document.addEventListener('fullscreenchange', () => {
    if (state) render();
    const b = $('#menu-fullscreen span');
    if (b) b.textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen';
  });

  const menu = $('#table-menu');
  const leaveBox = $('#leave-confirm');
  function openMenu() {
    if (!menu || menu.open) return;
    // The rules live on the front page; the menu shows the same ones.
    const body = $('#menu-rules-body');
    if (body && !body.childElementCount) body.innerHTML = $('#rules .rules-body').innerHTML.replace(/\sid="[^"]*"/g, '');
    $('#menu-fullscreen').hidden = !CAN_FULLSCREEN;
    $('#menu-share').hidden = !state;
    $('#menu-haptics').hidden = !navigator.vibrate;
    menu.querySelector('[data-menu="leave"]').hidden = !state;
    menu.showModal();
  }
  function askLeave() {
    // Between rounds, or in the lobby, nothing is lost by going: no question.
    const playing = state && state.game && state.game.phase !== 'ended';
    if (!playing) return leaveRoom();
    if (menu.open) menu.close();
    leaveBox.showModal();
  }
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-menu]');
    if (!el) return;
    const what = el.dataset.menu;
    if (what === 'fullscreen') return toggleFullscreen();
    if (what === 'share') return state && shareRoom();
    if (what === 'leave') return askLeave();
    if (what === 'leave-now') {
      leaveBox.close();
      return leaveRoom();
    }
  });

  // --- keys ----------------------------------------------------------------------
  //
  // Everything at the table can be done from the keyboard: Tab and the arrow
  // keys walk the cards, Enter or Space picks one, and a rank is named by its
  // own key. Nothing here fires while you are typing into a field.
  const RANK_KEYS = { a: 1, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 0: 10, t: 10, j: 11, q: 12, k: 13 };
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    if (document.querySelector('dialog[open]')) return;
    if (awaitingKey) return; // the end-of-round banner takes the next key
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

    if (key === 'f' && state) { e.preventDefault(); return toggleFullscreen(); }
    if (key === '?') {
      e.preventDefault();
      openMenu();
      const keys = menu.querySelector('.disclose');
      if (keys) keys.open = true;
      return;
    }
    if (key === 'Escape' && state) {
      if (ui.openMenu) return; // the lobby's dropdown closes itself
      if (ui.pu || ui.target || ui.note) {
        ui.pu = null;
        ui.target = null;
        ui.note = null;
        return render();
      }
      // Taken here, or the same key press reaches the menu as it opens and
      // closes it again.
      e.preventDefault();
      return openMenu();
    }
    if (!state || !state.game) return;
    const g = state.game;
    if (key === 'l' && g.phase === 'arrange' && !g.seats[state.you.seat].locked) {
      e.preventDefault();
      return act('lock', {});
    }
    if (key === 'n' && g.phase === 'play') {
      const card = e.target.closest && e.target.closest('.card[data-seat]');
      if (card && Number(card.dataset.seat) !== state.you.seat) {
        e.preventDefault();
        return act('note-open', card.dataset);
      }
    }
    // A rank key names a rank, but only while a row of ranks is on screen.
    if (key in RANK_KEYS && $('#app .ranks')) {
      const btn = $(`#app .ranks button[data-rank="${RANK_KEYS[key]}"]`);
      if (btn) {
        e.preventDefault();
        btn.click();
      }
      return;
    }
    // While arranging, left and right carry the card in focus along your own
    // row, a step at a time, stepping over any place the rules forbid, just
    // as a drag would.
    if ((key === 'ArrowLeft' || key === 'ArrowRight') && g.phase === 'arrange') {
      const card = e.target.closest && e.target.closest('.card.draggable');
      if (!card || !ui.arrange) return;
      e.preventDefault();
      const byId = new Map(g.seats[state.you.seat].cards.map((c) => [c.id, c]));
      const from = ui.arrange.indexOf(card.dataset.id);
      const step = key === 'ArrowLeft' ? -1 : 1;
      for (let to = from + step; to >= 0 && to < ui.arrange.length; to += step) {
        const next = ui.arrange.filter((id) => id !== card.dataset.id);
        next.splice(to, 0, card.dataset.id);
        if (legalOrder(next, byId)) {
          ui.arrange = next;
          render();
          const again = $(`#app .card.draggable[data-id="${card.dataset.id}"]`);
          if (again) again.focus();
          announce([`Moved to position ${to + 1}.`]);
          return;
        }
      }
      announce(['It can’t go any further that way.']);
      return;
    }
    // The arrows walk from card to card: along a row, and up and down between
    // rows to whichever card is nearest.
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) {
      const from = e.target.closest && e.target.closest('.card[tabindex]');
      if (!from) return;
      const cards = [...document.querySelectorAll('#app .card[tabindex]')];
      const r0 = from.getBoundingClientRect();
      const cx = r0.left + r0.width / 2;
      const cy = r0.top + r0.height / 2;
      let best = null;
      let bestD = Infinity;
      for (const c of cards) {
        if (c === from) continue;
        const r = c.getBoundingClientRect();
        const dx = r.left + r.width / 2 - cx;
        const dy = r.top + r.height / 2 - cy;
        const ok =
          key === 'ArrowLeft' ? dx < -4 && Math.abs(dy) < r0.height :
          key === 'ArrowRight' ? dx > 4 && Math.abs(dy) < r0.height :
          key === 'ArrowUp' ? dy < -r0.height / 2 : dy > r0.height / 2;
        if (!ok) continue;
        const d = key === 'ArrowLeft' || key === 'ArrowRight' ? Math.abs(dx) : Math.abs(dy) * 4 + Math.abs(dx);
        if (d < bestD) { bestD = d; best = c; }
      }
      if (best) {
        e.preventDefault();
        best.focus();
      }
    }
  });

  // After a redraw the card that had focus is a new element. Focus is put
  // back on its replacement, so a keyboard player does not start again from
  // the top of the page after every move.
  function keepFocus(fn) {
    const a = document.activeElement;
    const card = a && a.closest && a.closest('#app .card[data-seat]');
    const action = a && a.closest && !card && a.closest('#app [data-action]');
    const where = card ? `.card[data-seat="${card.dataset.seat}"][data-idx="${card.dataset.idx}"]`
      : action ? `[data-action="${action.dataset.action}"]${action.dataset.rank ? `[data-rank="${action.dataset.rank}"]` : ''}` : null;
    fn();
    if (!where) return;
    const again = $(`#app ${where}`);
    if (again && again.tabIndex >= 0) again.focus({ preventScroll: true });
  }

  // --- tips, once each -------------------------------------------------------------
  //
  // The first time somebody sees a part of the game, one line on what to do
  // with it, and a button to say they have got it. Never twice.
  const TIPS = {
    arrange: 'Drag a card to move it, or pick it with Tab and move it with the arrow keys. Lowest on the left, then lock in.',
    guess: 'Pick a card in someone else’s row, then name its rank. Tap any card on the table to keep private notes on it.',
    watch: 'Not your turn yet. Tap any hidden card to jot down what you think it is.',
  };
  let tipsSeen = {};
  try { tipsSeen = JSON.parse(localStorage.getItem('thievery-tips') || '{}') || {}; } catch { tipsSeen = {}; }
  function tip(name) {
    if (tipsSeen[name] || !TIPS[name]) return '';
    return `<div class="tip" role="note"><p>${esc(TIPS[name])}</p><button class="btn small ghost" type="button" data-action="tip-done" data-tip="${name}">Got it</button></div>`;
  }
  function tipDone(name) {
    tipsSeen[name] = 1;
    try { localStorage.setItem('thievery-tips', JSON.stringify(tipsSeen)); } catch {}
  }

  // --- the table is waiting on you -----------------------------------------
  //
  // A tab at the back of the pile has no way of knowing its turn has come
  // round, and people put phones in pockets. The title carries the news, and
  // only while the page is out of sight: a tab somebody is looking at does not
  // need to be shouted at.
  const BASE_TITLE = document.title;
  let titleTimer = 0;
  let titleFlipped = false;

  function syncTitle() {
    const g = state && state.game;
    const yours = g && g.phase === 'play' && g.turn === state.you.seat && !document.hasFocus();
    if (!yours) {
      if (titleTimer) clearInterval(titleTimer);
      titleTimer = 0;
      titleFlipped = false;
      if (document.title !== BASE_TITLE) document.title = BASE_TITLE;
      return;
    }
    if (titleTimer) return;
    document.title = '● Your turn — Thievery';
    titleFlipped = true;
    titleTimer = setInterval(() => {
      titleFlipped = !titleFlipped;
      document.title = titleFlipped ? '● Your turn — Thievery' : BASE_TITLE;
    }, 1300);
  }

  addEventListener('focus', syncTitle);
  addEventListener('blur', syncTitle);

  function leaveRoom() {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'leave' }));
    saveSession(null);
    state = null;
    ui.openMenu = null;
    dismissBanner();
    history.replaceState(null, '', '/cards');
    render();
  }

  // --- rendering -----------------------------------------------------------
  function render() {
    const home = $('#home');
    const app = $('#app');
    // In a room the page is the table and nothing else: the site's bar, its
    // tabs and its foot step aside (the table's own menu has the way out).
    document.body.classList.toggle('in-room', !!state || rejoining());
    if (!state) {
      if (rejoining()) {
        // On the way back to a room after a refresh or a link: the table's
        // outline straight away, rather than the front page flashing past.
        home.hidden = true;
        app.innerHTML = renderRejoining();
        return;
      }
      home.hidden = false;
      app.innerHTML = '';
      syncPopups(); // nothing follows you out of a room
      syncTitle();
      return;
    }
    home.hidden = true;
    noteFlips();
    // The notebook belongs to this room and this round, and is picked up again
    // after a refresh; a new deal opens a fresh page.
    loadNotes();
    // Per-seat UI state (pending guess, open note, card arrangement) must not
    // survive a new round or, in test mode, switching to a different seat.
    if (state.room.round !== renderedRound || state.you.seat !== renderedSeat) {
      if (state.room.round !== renderedRound && state.game && state.game.phase === 'arrange') dealStart = performance.now();
      renderedRound = state.room.round;
      renderedSeat = state.you.seat;
      ui.target = null;
      ui.note = null;
      ui.arrange = null;
      ui.openMenu = null;
    }
    keepFocus(() => {
      app.innerHTML = state.game ? renderGame() : renderLobby();
    });
    settleSwitches();
    syncPopups();
    if (state.game && dealStart && performance.now() - dealStart < 26 * DEAL_STEP + DEAL_FLIGHT) animateDeal();
    syncTitle();
    const log = $('#log');
    if (log) log.scrollTop = log.scrollHeight;
  }

  // Heading back into a room we were in, before the room has answered.
  const rejoining = () => !state && !halted && !!(session && session.code);

  function renderRejoining() {
    const row = (n) => `<div class="seat-row ghost-row"><div class="seat-head"><span class="skeleton" style="width:${6 + n}rem;height:1rem"></span></div>
        <div class="cards">${'<span class="card back-ghost"></span>'.repeat(5 + (n % 2))}</div></div>`;
    return `
      <div class="rejoin" role="status">
        <div class="rejoin-head">
          <span class="spinner" aria-hidden="true"></span>
          <p>Taking you back to room <b class="code">${esc(session.code)}</b>${DOTS}</p>
          <button class="btn small ghost" type="button" data-action="rejoin-cancel">Cancel</button>
        </div>
        <div class="table">${row(1)}${row(2)}${row(3)}</div>
      </div>`;
  }

  // Which cards have turned over, and where a guess has just missed, since the
  // table was last drawn. Somebody else's move arrives as a new snapshot with
  // no movement in it; these let the cards it touched move for a moment, so
  // the eye is taken to where it happened.
  let seenUp = null;
  let seenMisses = 0;
  let flipKeys = new Set();
  let missKey = '';
  function noteFlips() {
    const g = state.game;
    if (!g || g.phase === 'arrange') {
      seenUp = null;
      seenMisses = 0;
      flipKeys = new Set();
      missKey = '';
      return;
    }
    const had = seenUp !== null;
    const up = new Set();
    g.seats.forEach((s, si) => s.cards.forEach((c, ci) => c.faceUp && up.add(`${si}:${ci}`)));
    flipKeys = had ? new Set([...up].filter((k) => !seenUp.has(k))) : new Set();
    seenUp = up;
    const misses = g.misses || [];
    missKey = had && misses.length > seenMisses ? `${misses[misses.length - 1][0]}:${misses[misses.length - 1][1]}` : '';
    seenMisses = misses.length;
  }

  // A switch. The brass tile slides to whichever option is on; the slide is
  // started here rather than left to the markup, so it still runs after the
  // screen has been redrawn around it.
  const switchPos = new Map();
  function seg(name, opts, active, disabled = false) {
    const i = Math.max(0, active);
    return `<div class="seg ${disabled ? 'locked' : ''}" data-seg="${name}" data-i="${i}" style="--seg-n:${opts.length}">${opts
      .map((o, k) => `<button class="${k === i ? 'on' : ''}" ${o.attrs} ${disabled || o.off ? 'disabled' : ''}>${o.label}</button>`)
      .join('')}</div>`;
  }
  // Where the tile belongs, taken off the button itself. The options are all
  // the same width wherever there is room for them to be, but on a narrow
  // screen a long label keeps its own width, and then a fraction of the box
  // would leave the tile lying across the gap between two words.
  function placeTile(el, i) {
    const btn = el.children[i];
    if (!btn) return;
    el.style.setProperty('--seg-i', i);
    el.style.setProperty('--seg-x', `${btn.offsetLeft}px`);
    el.style.setProperty('--seg-w', `${btn.offsetWidth}px`);
  }
  function settleSwitches() {
    document.querySelectorAll('.seg[data-seg]').forEach((el) => {
      const key = el.dataset.seg;
      const to = Number(el.dataset.i) || 0;
      const from = switchPos.has(key) ? switchPos.get(key) : to;
      switchPos.set(key, to);
      placeTile(el, from);
      if (from === to) return;
      requestAnimationFrame(() => requestAnimationFrame(() => placeTile(el, to)));
    });
  }

  // A menu, in the same brass and ink as everything around it.
  function dropdown(name, opts, value, disabled = false) {
    const open = ui.openMenu === name && !disabled;
    const cur = opts.find((o) => o.value === value) || opts[0];
    const options = opts
      .map(
        (o) => `<li class="dd-opt ${o.value === value ? 'on' : ''}" role="option" aria-selected="${o.value === value}"
            data-action="dd-pick" data-dd="${name}" data-value="${esc(o.value)}">${esc(o.label)}</li>`,
      )
      .join('');
    return `
      <div class="dropdown ${open ? 'open' : ''}" data-dd="${name}">
        <button class="dd-btn" type="button" data-action="dd-toggle" data-dd="${name}" ${disabled ? 'disabled' : ''}
                aria-haspopup="listbox" aria-expanded="${open}">
          <span class="dd-value">${esc(cur ? cur.label : '')}</span><span class="dd-caret"></span>
        </button>
        ${open ? `<ul class="dd-menu" role="listbox">${options}</ul>` : ''}
      </div>`;
  }

  function topbar(extra = '') {
    const code = state.room.code;
    // Things you do now and then live up here, out of the way of the cards:
    // the room, the invite, full screen and the menu. What you do every turn
    // is in the panel at the bottom, in reach of a thumb.
    return `
      <div class="topbar">
        <div class="brand">
          <button type="button" class="logo-btn" data-action="logo-leave" title="Leave this room">
            <span class="wordmark">Thievery<em>.co.uk</em></span>
          </button>
          <small>Round ${state.room.round || '–'}</small>
        </div>
        <div class="codebox">
          <span class="muted">Room</span>
          <span class="code">${esc(code)}</span>
          <button class="btn small" data-action="copy-link">${icon('share')}${CAN_SHARE ? 'Invite' : 'Copy link'}</button>
          ${extra}
          ${CAN_FULLSCREEN ? `<button class="btn small icon-only" data-action="fullscreen" type="button" aria-label="${document.fullscreenElement ? 'Leave full screen' : 'Full screen'}" title="${document.fullscreenElement ? 'Leave full screen' : 'Full screen'} (F)">${icon('expand')}</button>` : ''}
          <button class="btn small" data-action="menu" type="button" aria-haspopup="dialog" title="Menu (Esc)">Menu</button>
        </div>
      </div>
      ${testBar()}`;
  }

  // Playing on your own: pick which seat to act as.
  function testBar() {
    if (!state.room.test) return '';
    const me = state.you.seat;
    const g = state.game;
    const seats = state.room.players
      .slice()
      .sort((a, b) => a.seat - b.seat)
      .map((p) => {
        const turn = g && g.phase === 'play' && g.turn === p.seat;
        return `<button class="btn small ${p.seat === me ? 'primary' : ''}" data-action="test-switch" data-seat="${p.seat}">
          ${p.seat + 1}. ${esc(p.name)}${turn ? ' ●' : ''}
        </button>`;
      });
    return `
      <div class="testbar">
        <span class="pill bad">Test mode</span>
        <span class="muted">Acting as:</span>
        ${seats.join('')}
      </div>`;
  }

  function tallyPanel() {
    const rows = Object.values(state.tally || {}).sort((a, b) => b.wins - a.wins);
    if (!rows.length) return '';
    return `
      <div class="panel">
        <h3>Wins this session</h3>
        <div class="tally">
          ${rows.map((r) => `<div><span>${esc(r.name)}</span><span class="wins">${r.wins}</span></div>`).join('')}
        </div>
      </div>`;
  }

  function handTotal(r) {
    return (r.hands || []).reduce((a, n) => a + (n || 0), 0);
  }

  const playersAt = (r, seat) => r.players.filter((p) => p.seat === seat);
  // A hand with two people at it takes a plural verb.
  const isAre = (seat) => (playersAt(state.room, seat).length > 1 ? 'are' : 'is');
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // -- lobby --
  // The table is a row of hands, not a row of people. The first three or four
  // arrivals take a hand each; anybody after that joins somebody already
  // seated, and the two of them play that hand together.
  function renderLobby() {
    const r = state.room;
    const me = state.you;
    const isHost = r.hostId === me.id;
    const teamsOn = r.seats === 4 && r.teams;
    // Bots do not take up a person's place: they hand their hand back rather
    // than keep anybody out, so the room is only full of people. Anybody who
    // arrived mid-round is holding a place rather than a hand, and is counted
    // for the room but seated nowhere until the next deal.
    const queue = r.players.filter((p) => p.waiting);
    const folk = r.players.filter((p) => !p.bot && !p.waiting);
    const full = folk.length >= r.maxPlayers;
    // Where the next person through the door will end up.
    const nextSeat = full ? -1 : folk.length % r.seats;

    // A bot holds its hand and nothing else: it cannot be moved around the
    // table, so it gets no arrows and takes no part in a swap.
    const occupant = (p) => {
      const isMe = p.id === me.id;
      const i = folk.indexOf(p);
      const above = folk[i - 1];
      const below = folk[i + 1];
      const pills = [
        isMe ? '<span class="pill">You</span>' : '',
        p.id === r.hostId ? '<span class="pill accent">Host</span>' : '',
        p.bot ? `<span class="pill bot">${BOT_LEVEL_LABEL[r.botLevel] || 'Bot'}</span>` : '',
      ].join(' ');
      const movable = isHost && !p.bot;
      return `
        <div class="occupant ${ui.swapPick === p.id ? 'selected' : ''} ${movable ? 'pick' : ''}"
             ${movable ? `data-action="pick-swap" data-id="${p.id}"` : ''}>
          <span class="dot ${p.bot ? 'bot' : p.connected ? '' : 'off'}"></span>
          <span class="name">${esc(p.name)} ${pills}</span>
          ${
            movable
              ? `<span class="order">
                  <button class="btn small ghost" data-action="move" data-a="${p.id}" data-b="${above?.id || ''}" ${above ? '' : 'disabled'} title="Move up">&#9650;</button>
                  <button class="btn small ghost" data-action="move" data-a="${p.id}" data-b="${below?.id || ''}" ${below ? '' : 'disabled'} title="Move down">&#9660;</button>
                </span>`
              : ''
          }
          ${isHost && !isMe ? `<button class="btn small ghost" data-action="kick" data-id="${p.id}" title="${p.bot ? 'Send it home' : 'Remove'}">&#10005;</button>` : ''}
        </div>`;
    };

    const seats = [];
    for (let i = 0; i < r.seats; i++) {
      const here = playersAt(r, i);
      const badges = [
        teamsOn ? `<span class="pill team-${i % 2}">Team ${i % 2 === 0 ? 'A' : 'B'}</span>` : '',
        r.firstSeat === i ? '<span class="pill accent">Leads</span>' : '',
        here.length > 1 ? '<span class="pill">Shared</span>' : '',
      ].join(' ');
      const hand = r.customDeal
        ? isHost
          ? `<input class="hand" type="number" min="1" max="24" value="${r.hands?.[i] ?? ''}" data-change="hand-size" data-seat="${i}" title="Cards dealt to hand ${i + 1}" />`
          : `<span class="pill">${r.hands?.[i] ?? '?'} cards</span>`
        : '';
      // An open half of a seat is only called out where the next arrival will
      // actually land, so the list does not read as a row of gaps — and a hand
      // the house is holding is handed over rather than shared.
      let open = '';
      const sharingNext = i === nextSeat && here.length && !here.some((p) => p.bot);
      if (!here.length) {
        open = `<div class="occupant open">
            <span>Waiting for a player${DOTS}</span>
            ${isHost ? `<button class="btn small" data-action="add-bot" data-seat="${i}">Add a bot</button>` : ''}
          </div>`;
      } else if (sharingNext) {
        open = `<div class="occupant open"><span>The next to join shares this hand${DOTS}</span></div>`;
      } else if (i === nextSeat) {
        open = `<div class="occupant open"><span>The next person to join takes over from the bot${DOTS}</span></div>`;
      }
      seats.push(`
        <li class="${here.length ? '' : 'empty'}">
          <span class="seat">${i + 1}</span>
          <div class="occupants">${here.map(occupant).join('')}${open}</div>
          ${badges}
          ${hand}
        </li>`);
    }

    const ready = r.players.length >= r.seats;
    const short = r.seats - r.players.length;
    const spare = r.maxPlayers - folk.length;
    const host = r.players.find((p) => p.id === r.hostId);

    return `
      ${topbar('<button class="btn small ghost" data-action="leave">Leave</button>')}
      <div class="lobby">
        <div style="display:flex;flex-direction:column;gap:18px">
          ${
            me.waiting
              ? `<div class="panel waiting-note">
                   <h2>You&rsquo;re in. You&rsquo;ll be dealt in next round.</h2>
                   <p class="panel-note lead">
                     A round is already being played and its cards are dealt, so there is no hand to give you
                     until it finishes. You have a place at this table and will be dealt in the moment it does.
                     Nothing of the round in progress is sent to you in the meantime.
                   </p>
                 </div>`
              : ''
          }
          <div class="panel big-code">
            <div class="muted" style="margin-bottom:8px">Share this code</div>
            <span class="code">${esc(r.code)}</span>
            <p>Friends can join at <b>${esc(location.host)}/cards</b> with this code, or use the invite link.</p>
          </div>
          <div class="panel">
            <h2>Players <span class="muted">(${r.players.length}/${r.maxPlayers})</span><span class="panel-sub">hand order is the order of play</span></h2>
            <ul class="players">${seats.join('')}</ul>
            <p class="panel-note">
              ${r.seats} hands are dealt. The first ${r.seats} players get one each. Anyone after that shares a hand with someone already seated: they see the same cards, and either can play on their turn.
            </p>
            ${
              r.powerUps
                ? `<p class="panel-note">
                     At ${r.seats} hands the 26 cards are spread ${SPLIT_LABEL[r.seats]}, so rows are short and hidden cards are harder to pin down. To make up for it, this size is played with <b>power-ups</b>: you draw one at the start of each turn and can hold up to three.
                   </p>
                   <p class="panel-note">
                     Five and six are still ${r.seats} hands rather than ${r.seats} people: everyone can have a hand of their own, and anyone past the ${r.seats === 5 ? 'fifth' : 'sixth'} doubles up exactly as they would at a smaller table. A shared hand shares its power-ups too.
                   </p>`
                : ''
            }
            ${
              queue.length
                ? `<p class="panel-note">Waiting for the next deal: ${queue.map((p) => esc(p.name)).join(', ')}. They have places here and take hands when this round ends.</p>`
                : ''
            }
            <p class="panel-note">
              Empty hands can be given to bots, so one or two of you can still play a full table. A bot hands its seat over as soon as a person joins.
            </p>
            ${
              r.customDeal
                ? `<p class="panel-note">Hand sizes: ${handTotal(r)} of 26 cards${handTotal(r) === 26 ? '' : ' (must add up to 26)'}.</p>`
                : ''
            }
            ${
              isHost
                ? `<p class="panel-note">Use the arrows to change the order of play, or click two players to swap them. That&rsquo;s also how you choose who shares with whom.${
                    teamsOn ? ' Hands 1 &amp; 3 are Team A, 2 &amp; 4 are Team B.' : ''
                  }</p>`
                : ''
            }
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:18px">
          <div class="panel settings">
            <h2>Settings</h2>
            <div class="setting">
              <div><div class="label">Hands</div><div class="hint">${
                r.powerUps
                  ? `${SPLIT_LABEL[r.seats]} &middot; dealt with power-ups &middot; room for ${r.seats * 2} players`
                  : `26 cards between them &middot; room for ${r.seats * 2} players`
              }</div></div>
              ${seg(
                'seats',
                SEAT_COUNTS.map((m) => ({ label: m, attrs: `data-action="seats" data-seats="${m}"` })),
                SEAT_COUNTS.indexOf(r.seats),
                !isHost,
              )}
            </div>
            <div class="setting">
              <div><div class="label">Partnerships</div><div class="hint">${
                r.seats === 4 ? 'Hands 1 &amp; 3 play against hands 2 &amp; 4' : 'Only at a table of four hands'
              }</div></div>
              ${seg(
                'teams',
                [
                  { label: 'Solo', attrs: 'data-action="teams" data-teams="0"' },
                  { label: 'Teams', attrs: 'data-action="teams" data-teams="1"' },
                ],
                teamsOn ? 1 : 0,
                !(isHost && r.seats === 4),
              )}
            </div>
            <div class="setting">
              <div><div class="label">Deal</div><div class="hint">${
                r.customDeal ? 'You choose how many cards each hand gets' : `A random ${SPLIT_LABEL[r.seats]} split every round`
              }</div></div>
              ${seg(
                'deal',
                [
                  { label: 'Random', attrs: 'data-action="deal" data-custom="0"' },
                  { label: 'Custom', attrs: 'data-action="deal" data-custom="1"' },
                ],
                r.customDeal ? 1 : 0,
                !isHost,
              )}
            </div>
            <div class="setting">
              <div><div class="label">Bots</div><div class="hint">${BOT_LEVEL_HINT[r.botLevel]}</div></div>
              ${seg(
                'botLevel',
                BOT_LEVELS.map((l) => ({ label: BOT_LEVEL_LABEL[l], attrs: `data-action="bot-level" data-level="${l}"` })),
                BOT_LEVELS.indexOf(r.botLevel),
                !isHost,
              )}
            </div>
            <div class="setting">
              <div><div class="label">First to play</div><div class="hint">${
                r.firstSeat !== null ? 'The same hand leads every round' : 'Chosen at random, then round the table'
              }</div></div>
              ${dropdown(
                'first',
                [
                  { value: '', label: 'Rotate' },
                  ...Array.from({ length: r.seats }, (_, i) => ({
                    value: String(i),
                    label: `${i + 1}. ${playersAt(r, i).map((p) => p.name).join(' & ') || 'Empty'}`,
                  })),
                ],
                r.firstSeat === null || r.firstSeat === undefined ? '' : String(r.firstSeat),
                !isHost,
              )}
            </div>
            ${
              isHost
                ? `<div class="lobby-actions">
                    <button class="btn" data-action="shuffle">Shuffle seats</button>
                    <button class="btn primary" data-action="start" ${ready ? '' : 'disabled'}>Start game</button>
                  </div>
                  <div class="panel-note">${
                    ready
                      ? spare > 0
                        ? `Ready when you are. ${plural(spare, 'more player')} can still join${
                            folk.length < r.players.length ? ', taking over from a bot' : ' and share a hand'
                          }.`
                        : 'The table is full.'
                      : `Waiting for ${plural(short, 'more player')}, or add a bot to ${
                          short === 1 ? 'the empty hand' : 'the empty hands'
                        }${DOTS}`
                  }</div>`
                : `<div class="panel-note lead">${esc(host?.name || 'The host')} will start the game${
                    ready ? '' : ` once ${plural(r.seats, 'player')} are here`
                  }.</div>`
            }
          </div>
          ${tallyPanel()}
        </div>
      </div>`;
  }

  // -- game --
  function renderGame() {
    const g = state.game;
    const me = state.you.seat;
    const order = [];
    for (let k = 1; k <= g.numSeats; k++) order.push((me + k) % g.numSeats); // me last (bottom)

    return `
      ${topbar(g.phase === 'ended' ? '<button class="btn small ghost" data-action="leave">Leave</button>' : '')}
      <div class="game">
        <div class="table ${ui.target ? 'picking' : ''}">${order.map((si) => seatRow(si)).join('')}</div>
        <div class="side">
          <div class="panel action ${g.phase === 'ended' && g.result.winners.includes(me) ? 'celebrate' : ''}">${actionPanel()}</div>
          ${powerPanel()}
          ${tallyPanel()}
          <div class="panel">
            <h3>Log</h3>
            <div class="log" id="log">
              ${g.log.map((e) => `<div class="${e.kind || ''} ${e.priv ? 'priv' : ''}">${esc(e.text)}</div>`).join('')}
            </div>
          </div>
        </div>
      </div>
      ${playBar()}`;
  }

  // --- the state of play -------------------------------------------------------
  //
  // One compact bar under the table: whose turn it is, the round, how much of
  // your own hand is still hidden, and, when there is exactly one thing for you
  // to do next, the button for it. The panel says what is happening in words;
  // this is the glance. It is drawn after the panel, which settles ui.note.
  // Not a live region: #announce already says every move out loud.
  function playBar() {
    const g = state.game;
    const me = state.you.seat;
    const own = g.seats[me];
    if (!own) return '';
    const down = own.cards.filter((c) => !c.faceUp).length;
    const live = g.phase === 'play';
    const turn = g.phase === 'arrange' ? (own.locked ? 'Waiting for the others' : 'Arrange your cards')
      : g.phase === 'ended' ? 'Round over'
      : g.turn === me ? 'Your turn' : `${possessive(g.names[g.turn])} turn`;
    let go = null;
    if (g.phase === 'arrange' && !own.locked) go = { action: 'lock', label: 'Lock in', icon: 'check' };
    else if (g.phase === 'ended' && state.room.hostId === state.you.id) go = { action: 'new-round', label: 'Play again', icon: 'play' };
    else if (live && ui.note && !ui.pu && g.turn === me && g.step === 'guess' && ui.note.seat !== me) {
      go = { action: 'note-guess', label: 'Guess this card', icon: 'play' };
    }
    return `
      <section class="playbar" aria-label="State of play">
        <p class="playbar-facts">
          <span class="playbar-turn">${live ? '<span aria-hidden="true">▶</span>' : ''}${esc(turn)}</span>
          <span class="playbar-fact">Round <b>${esc(String(state.room.round || '–'))}</b></span>
          <span class="playbar-fact"><b>${down}</b> of ${own.cards.length} face down</span>
        </p>
        ${go ? `<button class="playbar-go" type="button" data-action="${go.action}"><span class="playbar-go-disc">${icon(go.icon)}</span>${go.label}</button>` : ''}
      </section>`;
  }

  function stepLabel(g) {
    return { show: 'being shown a card', guess: 'guessing' }[g.step] || '';
  }

  // Whose turn comes after this one. A hand with nothing left to hide has no
  // turn of its own any more and is skipped, exactly as the rules skip it.
  function nextUp(g) {
    if (g.phase !== 'play') return null;
    for (let k = 1; k <= g.numSeats; k++) {
      const s = (g.turn + k) % g.numSeats;
      if (g.seats[s].cards.some((c) => !c.faceUp)) return s;
    }
    return null;
  }

  function seatRow(si) {
    const g = state.game;
    const me = state.you.seat;
    const s = g.seats[si];
    const mine = si === me;
    const here = playersAt(state.room, si);
    const active = g.phase === 'play' && g.turn === si;
    const down = s.cards.filter((c) => !c.faceUp).length;

    const badges = [];
    // Whose turn it is, said three ways: the row is lit, this word is on it,
    // and the word carries an arrow. Colour alone would say it to fewer people.
    if (active) badges.push(`<span class="pill accent turn-pill"><span aria-hidden="true">▶</span> ${mine ? 'Your turn' : 'Their turn'}</span>`);
    if (mine) badges.push('<span class="pill">You</span>');
    // At five and six hands the order of play is worth stating rather than
    // counting: a row outlined as active says whose turn it is and nothing
    // about whose it is about to be.
    if (!active && si === nextUp(g)) badges.push('<span class="pill next">Next</span>');
    if (g.teams) badges.push(`<span class="pill team-${s.team}">Team ${s.team === 0 ? 'A' : 'B'}</span>`);
    if (g.teams && g.partnerSeat === si) badges.push('<span class="pill accent">Partner</span>');
    if (here.length > 1) badges.push('<span class="pill">Shared hand</span>');
    if (here.some((p) => p.bot)) badges.push(`<span class="pill bot">${BOT_LEVEL_LABEL[state.room.botLevel] || 'Bot'} bot</span>`);
    // A hand with two players at it is only unattended once both have gone.
    const away = here.filter((p) => !p.connected && !p.bot);
    if (here.length && away.length === here.length) badges.push('<span class="pill bad">Offline</span>');
    else for (const p of away) badges.push(`<span class="pill bad">${esc(p.name)} offline</span>`);
    const pu = g.powerUps;
    if (pu && pu.shielded[si]) badges.push('<span class="pill watch">Stakeout</span>');
    if (pu && pu.forcedAll[si] !== null && pu.forcedAll[si] !== undefined) {
      badges.push(`<span class="pill watch">Sent after ${esc(g.names[pu.forcedAll[si]])}</span>`);
    }
    const ended = g.phase === 'ended';
    const won = ended && g.result.winners.includes(si);
    const lost = ended && g.result.losers.includes(si);
    if (won) badges.push('<span class="pill accent">Winner</span>');

    let status = '';
    const house = here.some((p) => p.bot);
    if (g.phase === 'arrange') status = s.locked ? 'Locked in' : mine ? 'Arrange your cards' : `Arranging${DOTS}`;
    else if (g.phase === 'play') status = active ? (house && g.step === 'guess' ? `Thinking${DOTS}` : stepLabel(g)) : `${down} face down`;
    else status = `${down} face down`;

    let cards;
    if (g.phase === 'arrange' && mine && !s.locked) {
      cards = arrangeCards(s.cards);
    } else {
      cards = s.cards.map((c, ci) => cardEl(c, si, ci, cardOpts(si, ci, c))).join('');
    }

    return `
      <div class="seat-row ${active ? 'active' : ''} ${mine ? 'me' : ''} ${won ? 'winner' : ''} ${lost ? 'loser' : ''}">
        <div class="seat-head">
          <span class="faint">${si + 1}</span>
          <span class="name">${esc(g.names[si])}</span>
          ${badges.join(' ')}
          <span class="status">${status}</span>
        </div>
        <div class="cards indexed">${cards}</div>
      </div>`;
  }

  // --- what a card cannot be -----------------------------------------------
  //
  // Every miss is said out loud at the table and written into the log, so a
  // card carries a count of the guesses that have already died on it. That is
  // a reminder of something public, not a deduction.
  //
  // The table does no more than that. It used to work out what a card could
  // not be — the misses, plus the one-of-each-rank-in-each-colour rule — and
  // refuse the ranks it had ruled out, which meant the game was playing the
  // hardest part of itself and a player could not be wrong even on purpose.
  // Reading the table is the game. What is here instead is a notebook: your
  // own marks, on your own screen, right or wrong.

  // Which ranks have already missed at this exact card, as their labels.
  function missesAt(seat, idx) {
    return (state.game.misses || [])
      .filter(([s, i]) => s === seat && i === idx)
      .map(([, , rank]) => RANKS[rank - 1]);
  }

  // --- the notebook ----------------------------------------------------------
  //
  // A mark on a card: 'no' for a rank you have ruled out and 'maybe' for one
  // you fancy. It is yours alone — nothing here is ever sent to the server, so
  // nobody else can read your reasoning and a wrong note costs you only what
  // being wrong costs you.
  //
  // It is kept per room and per round, because a card is only the card it is
  // until the next deal, and in sessionStorage so that a refresh mid-round —
  // which puts you straight back in your seat — does not wipe out the half of
  // the game you were holding in your head.

  let notes = {};
  let notesKey = '';

  function notesFor(seat, idx) {
    return notes[`${seat}:${idx}`] || { no: [], maybe: [] };
  }

  function loadNotes() {
    const key = `thievery:notes:${state.room.code}:${state.room.round || 0}`;
    if (key === notesKey) return;
    notesKey = key;
    const saved = loadJSON(key);
    notes = saved && typeof saved === 'object' ? saved : {};
  }

  function saveNotes() {
    try {
      sessionStorage.setItem(notesKey, JSON.stringify(notes));
    } catch {
      // A browser that will not remember is a browser that forgets on refresh.
      // The notes still work for as long as the page is up.
    }
  }

  // One tap rules a rank out, a second calls it likely, a third takes the mark
  // off again — the whole notebook on one row of buttons.
  function markRank(seat, idx, rank) {
    const key = `${seat}:${idx}`;
    const note = notes[key] || { no: [], maybe: [] };
    const wasNo = note.no.includes(rank);
    const wasMaybe = note.maybe.includes(rank);
    note.no = note.no.filter((r) => r !== rank);
    note.maybe = note.maybe.filter((r) => r !== rank);
    if (!wasNo && !wasMaybe) note.no.push(rank);
    else if (wasNo) note.maybe.push(rank);
    if (note.no.length || note.maybe.length) notes[key] = note;
    else delete notes[key];
    saveNotes();
  }

  function clearNote(seat, idx) {
    delete notes[`${seat}:${idx}`];
    saveNotes();
  }

  function cardOpts(si, ci, c) {
    const g = state.game;
    const me = state.you.seat;
    const opts = { mine: si === me, index: true };
    // Carried on every face-down card that is not ours, whosever turn it is:
    // it is the table's knowledge, not the active player's.
    if (!opts.mine && !c.faceUp && g.phase !== 'arrange') {
      const no = missesAt(si, ci);
      if (no.length) opts.ruled = no;
      // Your own marks, and whether this is the card the notebook is open at.
      const note = notesFor(si, ci);
      if (note.no.length || note.maybe.length) opts.note = note;
      if (ui.note && ui.note.seat === si && ui.note.idx === ci) opts.noting = true;
      // Any of them can be written on, whosever turn it is.
      if (g.phase === 'play' && !ui.pu) opts.notable = true;
    }
    if (g.phase !== 'play' || c.faceUp) return opts;
    const myTurn = g.turn === me;
    // A power-up waiting on a card takes over the table: only the cards it
    // could legally be pointed at light up.
    const want = ui.pu ? puWants() : null;
    if (want === 'card') {
      // A vault cannot be cracked through a stakeout, so that hand does not
      // light up: the server refuses it either way, and a lit card that comes
      // back as an error message is a card that should not have been lit.
      const watched = ui.pu.id === 'vault_crack' && g.powerUps && g.powerUps.shielded[si];
      if (si !== me && !watched) opts.selectable = true;
      return opts;
    }
    if (ui.pu) return opts;
    if (g.step === 'show' && g.partnerSeat === g.turn && si === me) opts.selectable = true;
    if (g.step === 'guess' && myTurn && g.seats[si].team !== g.seats[me].team) {
      const pu = g.powerUps;
      // A hand under a stakeout is nobody's to shoot at until it plays again,
      // and a hand that has been sent somewhere may only shoot there. Both
      // are refused by the server either way; leaving the cards lit would only
      // invite a click that comes back as an error.
      const watched = pu && pu.shielded[si];
      const sentElsewhere = pu && pu.forced !== null && pu.forced !== undefined && pu.forced !== si;
      if (!watched && !sentElsewhere) {
        opts.selectable = true;
        if (ui.target && ui.target.seat === si && ui.target.idx === ci) opts.selected = true;
      }
    }
    return opts;
  }

  function cardEl(c, si, ci, opts = {}) {
    const cls = ['card', c.color || 'unknown', c.faceUp ? 'faceup' : 'down'];
    if (opts.mine) cls.push('mine');
    if (opts.draggable) cls.push('draggable');
    if (opts.dragging) cls.push('dragging');
    if (c.shown) cls.push('shown');
    // A card you cased carries the two ranks it could be, in place of a rank.
    const cased = !c.rank && Array.isArray(c.cased) ? c.cased.map((r) => RANKS[r - 1]) : null;
    if (cased) cls.push('cased');
    if (opts.selectable) cls.push('selectable');
    if (opts.selected) cls.push('selected');
    if (opts.target) cls.push('target');
    if (opts.notable) cls.push('notable');
    if (opts.noting) cls.push('noting');
    if (flipKeys.has(`${si}:${ci}`)) cls.push('flipped-in');
    if (missKey === `${si}:${ci}`) cls.push('missed-at');
    const rank = c.rank ? RANKS[c.rank - 1] : cased ? cased.join('/') : '';
    // Red and black are also told apart by shape, for anybody who cannot tell
    // them apart by colour: a red card lies on its side, and each carries its
    // own mark in the corner, a diamond for red and a spade for black.
    const suit = c.color === 'red' ? '♦' : c.color === 'black' ? '♠' : '';
    const ruled = opts.ruled && opts.ruled.length
      ? `<span class="ruled" title="Ruled out already: ${esc(opts.ruled.join(', '))}">${opts.ruled.length}</span>`
      : '';
    // Your own mark on the card: what you fancy it is if you have said so,
    // and otherwise how many ranks you have crossed off it.
    const note = opts.note;
    const maybes = note ? note.maybe.map((r) => RANKS[r - 1]) : [];
    const nos = note ? note.no.map((r) => RANKS[r - 1]) : [];
    const noteSay = [
      maybes.length ? `You think: ${maybes.join(' or ')}` : '',
      nos.length ? `You ruled out: ${nos.join(', ')}` : '',
    ].filter(Boolean).join('. ');
    const noted = note
      ? `<span class="noted ${maybes.length ? 'maybe' : ''}" title="${esc(noteSay)}">${
          maybes.length ? esc(maybes.slice(0, 2).join('/')) : nos.length
        }</span>`
      : '';
    const title = c.shown
      ? 'Shown to you by your partner'
      : cased
      ? `You cased it: ${cased.join(' or ')}`
      : [opts.ruled && opts.ruled.length ? `Not ${opts.ruled.join(', not ')}` : '', noteSay]
          .filter(Boolean)
          .join(' — ');
    // A card you can act on has to be reachable from a keyboard as well as
    // from a pointer, so it is announced as a button and can be tabbed to.
    // The label is what a card actually is to somebody who cannot see it: a
    // colour, a place in the row, and whatever the table has ruled out.
    const reachable = opts.selectable || opts.draggable || opts.notable;
    const label = c.faceUp
      ? `${rank} of ${c.color}, face up`
      : `${opts.mine || c.shown ? `${rank}, ` : cased ? `${cased.join(' or ')}, ` : ''}${c.color || 'unknown'} card, position ${ci + 1}${
          opts.ruled && opts.ruled.length ? `, ruled out: ${opts.ruled.join(', ')}` : ''
        }${noteSay ? `, your note: ${noteSay}` : ''}${opts.selected ? ', picked' : opts.selectable ? ', can be picked' : ''}`;
    return `<div class="${cls.join(' ')}" data-action="card" data-seat="${si}" data-idx="${ci}" ${opts.draggable ? `data-id="${c.id}"` : ''}
      ${reachable ? 'role="button" tabindex="0"' : ''} aria-label="${esc(label)}" title="${esc(title)}">
      <span class="rank">${rank}</span>${suit ? `<span class="suit" aria-hidden="true">${suit}</span>` : ''}<i class="gloss"></i>${ruled}${noted}${opts.index ? `<span class="idx">${ci + 1}</span>` : ''}
    </div>`;
  }

  function arrangeCards(cards) {
    if (!ui.arrange) ui.arrange = cards.map((c) => c.id);
    const byId = new Map(cards.map((c) => [c.id, c]));
    return ui.arrange
      .map((id, i) => cardEl(byId.get(id), state.you.seat, i, { mine: true, index: true, draggable: true, dragging: id === drag.id && drag.active }))
      .join('');
  }

  // Aces go anywhere, everything else ascending — the same rule the table uses.
  function legalOrder(ids, byId) {
    const nonAces = ids.map((id) => byId.get(id)).filter((c) => c.rank !== 1);
    for (let i = 1; i < nonAces.length; i++) if (nonAces[i].rank < nonAces[i - 1].rank) return false;
    return true;
  }

  // --- the feel of a card --------------------------------------------------
  // A card you can act on leans towards the pointer and catches the light.
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function setTilt(el, px, py) {
    el.style.setProperty('--ry', `${((px - 0.5) * 30).toFixed(1)}deg`);
    el.style.setProperty('--rx', `${((0.5 - py) * 30).toFixed(1)}deg`);
    el.style.setProperty('--gx', `${(px * 100).toFixed(0)}%`);
    el.style.setProperty('--gy', `${(py * 100).toFixed(0)}%`);
  }
  function clearTilt(el) {
    for (const p of ['--rx', '--ry', '--gx', '--gy']) el.style.removeProperty(p);
  }
  $('#app').addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || drag.id) return;
    const el = e.target.closest('.card.selectable, .card.draggable, .card.selected');
    if (!el) return;
    const r = el.getBoundingClientRect();
    setTilt(el, clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1));
  });
  $('#app').addEventListener(
    'pointerout',
    (e) => {
      const el = e.target.closest('.card');
      if (el && !el.contains(e.relatedTarget)) clearTilt(el);
    },
    true,
  );

  // --- dragging a card into place (mouse or finger) -------------------------
  const drag = { id: null, el: null, clone: null, active: false, startX: 0, startY: 0, offX: 0, offY: 0, lastX: 0, lastY: 0, settle: 0 };

  function startDrag() {
    const r = drag.el.getBoundingClientRect();
    const clone = drag.el.cloneNode(true);
    clone.classList.add('drag-clone');
    clone.classList.remove('dragging');
    clone.querySelector('.idx')?.remove();
    clone.style.width = `${r.width}px`;
    clone.style.height = `${r.height}px`;
    document.body.appendChild(clone);
    drag.clone = clone;
    drag.active = true;
    render();
  }

  function moveClone(e) {
    const clone = drag.clone;
    clone.style.left = `${e.clientX - drag.offX}px`;
    clone.style.top = `${e.clientY - drag.offY}px`;
    // The card swings with the motion, like it's being carried, then settles.
    const vx = e.clientX - drag.lastX;
    const vy = e.clientY - drag.lastY;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    clone.style.setProperty('--ry', `${clamp(vx * 2.2, -35, 35).toFixed(1)}deg`);
    clone.style.setProperty('--rx', `${clamp(-vy * 2.2, -35, 35).toFixed(1)}deg`);
    clearTimeout(drag.settle);
    drag.settle = setTimeout(() => {
      if (drag.clone) {
        drag.clone.style.setProperty('--ry', '0deg');
        drag.clone.style.setProperty('--rx', '0deg');
      }
    }, 90);
  }

  function reorderAt(x, y) {
    const g = state.game;
    const cards = g.seats[state.you.seat].cards;
    const byId = new Map(cards.map((c) => [c.id, c]));
    const els = [...document.querySelectorAll('.seat-row.me .card.draggable')].filter((el) => el.dataset.id !== drag.id);
    if (!els.length) return;
    // The card lands beside whichever neighbour it is nearest, on the side the
    // pointer is on.
    let nearest = null;
    let best = Infinity;
    let before = false;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const d = Math.hypot(x - cx, (y - cy) * 2);
      if (d < best) {
        best = d;
        nearest = el;
        before = x < cx;
      }
    }
    const others = ui.arrange.filter((id) => id !== drag.id);
    const slot = others.indexOf(nearest.dataset.id) + (before ? 0 : 1);
    const next = [...others];
    next.splice(slot, 0, drag.id);
    if (next.join() === ui.arrange.join()) return;
    if (!legalOrder(next, byId)) return; // a spot the rules forbid: the row just doesn't move
    ui.arrange = next;
    render();
  }

  function endDrag() {
    if (!drag.id) return;
    drag.clone?.remove();
    const wasActive = drag.active;
    drag.id = null;
    drag.el = null;
    drag.clone = null;
    drag.active = false;
    if (wasActive) render();
  }

  $('#app').addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.card.draggable');
    if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const r = el.getBoundingClientRect();
    drag.id = el.dataset.id;
    drag.el = el;
    drag.active = false;
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    drag.offX = e.clientX - r.left;
    drag.offY = e.clientY - r.top;
    e.preventDefault();
  });
  document.addEventListener('pointermove', (e) => {
    if (!drag.id) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 5) return;
      startDrag();
    }
    moveClone(e);
    reorderAt(e.clientX, e.clientY);
  });
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);

  // --- power-ups -----------------------------------------------------------
  //
  // Five and six hands are dealt with these; smaller tables never see any of
  // this. Playing one is a little conversation: pick it, then nominate
  // whatever it needs — a card, a hand, somebody to send somewhere —
  // and it goes the moment the last of those is answered. `ui.pu` is where
  // that half-finished conversation lives.

  const puCard = (id) => catalog && catalog[id];

  // What the power-up being played still wants nominated, in order.
  function puWants() {
    if (!ui.pu) return null;
    const card = puCard(ui.pu.id);
    if (!card) return null;
    return card.targets.find((t) => ui.pu.picked[t] === undefined) || null;
  }

  function puBegin(id) {
    const card = puCard(id);
    if (!card) return;
    ui.pu = { id, picked: {} };
    // Nothing to nominate: it goes straight out.
    if (!card.targets.length) return puSend();
    render();
  }

  function puPick(what, value) {
    if (!ui.pu) return;
    ui.pu.picked[what] = value;
    if (!puWants()) return puSend();
    render();
  }

  function puSend() {
    const { id, picked } = ui.pu;
    const opts = {};
    if (picked.card) opts.target = picked.card;
    if (picked.hand !== undefined) opts.hand = picked.hand;
    if (picked.player !== undefined) opts.player = picked.player;
    ui.pu = null;
    send({ type: 'powerup', id, opts });
    render();
  }

  // The hands somebody can be pointed at, as buttons. Used for both 'hand'
  // and 'player', because a player is named here by the hand they are at.
  function handButtons(what, { allowSelf = false, exclude = [] } = {}) {
    const g = state.game;
    const me = state.you.seat;
    const pu = g.powerUps;
    const list = [];
    for (let si = 0; si < g.numSeats; si++) {
      if (!allowSelf && si === me) continue;
      if (exclude.includes(si)) continue;
      // Why this hand is not on offer, if it is not. A pickpocket is the only
      // one of these the rules can refuse outright, and offering a hand that
      // will come back as an error is offering nothing.
      let no = null;
      if (what === 'hand' && ui.pu && ui.pu.id === 'pickpocket') {
        if (pu && pu.shielded[si]) no = 'Under a stakeout until they play again';
        else if (!g.seats[si].cards.some((c) => !c.faceUp)) no = 'Every card in that hand is face up';
      }
      list.push(
        `<button class="btn small" data-action="pu-hand" data-what="${what}" data-seat="${si}"
                 ${no ? `disabled title="${esc(no)}"` : ''}>${esc(g.names[si])}</button>`,
      );
    }
    return `<div class="actions-row wrap">${list.join('')}</div>`;
  }

  // The side panel: what this hand is carrying, and what it may play now.
  function powerPanel() {
    const g = state.game;
    if (!g.powered || !g.powerUps || !catalog) return '';
    const p = g.powerUps;
    const me = state.you.seat;
    const myTurn = g.turn === me && g.step === 'guess' && g.phase === 'play';

    const held = p.kit.map((id) => {
      const c = puCard(id);
      if (!c) return '';
      // The alarm is the one you can pull when it is not your turn.
      const playable =
        g.phase === 'play' && (id === 'alarm_trip' ? p.chain > 0 : myTurn && !ui.pu);
      const chosen = ui.pu && ui.pu.id === id;
      return `
        <button class="pu ${c.tier} ${playable ? '' : 'idle'} ${chosen ? 'chosen' : ''}"
                data-action="pu-play" data-id="${id}" ${playable ? '' : 'disabled'}>
          <span class="pu-tier">${esc(c.tierLabel)}</span>
          <span class="pu-name">${esc(c.name)}</span>
          <span class="pu-blurb">${esc(c.blurb)}</span>
        </button>`;
    }).join('');

    const empty = '<p class="sub">Nothing in hand. You draw one at the start of your turn.</p>';
    const chain = p.chain > 1
      ? `<p class="pu-chain">${esc(g.names[g.turn])} ${plural(p.chain, 'card')} into a run.</p>`
      : '';

    return `
      <div class="panel powerups">
        <h3>Power-ups <span class="faint">${p.kit.length}/${p.limit}</span></h3>
        ${chain}
        ${p.kit.length ? `<div class="pu-hand">${held}</div>` : empty}
        ${p.spare ? `<p class="sub">${plural(p.spare, 'wrong guess')} will not end your turn.</p>` : ''}
      </div>`;
  }

  // What the action panel says while a power-up is waiting on a nomination.
  function puPrompt() {
    const g = state.game;
    const card = puCard(ui.pu.id);
    const want = puWants();
    const cancel = '<div class="actions-row"><button class="btn ghost" data-action="pu-cancel">Put it back</button></div>';
    const head = `<p class="prompt">${esc(card.name)}</p>`;

    if (want === 'card') {
      return `${head}<p class="sub">Click any face-down card that is not your own.</p>${cancel}`;
    }
    if (want === 'player') {
      const already = ui.pu.picked.hand === undefined ? [] : [ui.pu.picked.hand];
      return `${head}<p class="sub">Whose next guess are you sending?</p>${handButtons('player', { exclude: already })}${cancel}`;
    }
    if (want === 'hand') {
      const already = ui.pu.picked.player === undefined ? [] : [ui.pu.picked.player];
      const what = { pickpocket: 'Whose pocket?', stakeout: 'Which hand are you watching?', misdirection: 'Send them after which hand?' }[ui.pu.id];
      return `${head}<p class="sub">${esc(what || 'Pick a hand.')}</p>${handButtons('hand', { allowSelf: ui.pu.id === 'misdirection', exclude: already })}${cancel}`;
    }
    return `${head}${cancel}`;
  }

  // The row of ranks, in two jobs. Naming a card it carries your own marks —
  // struck for a rank you have ruled out, ringed for one you fancy — but every
  // button still works: a note is a note, not a rule, and a guess the table
  // knows is wrong is yours to make. Marking up a card it is the notebook
  // itself, and a tap writes rather than guesses.
  function rankButtons(target = null, marking = false) {
    const note = target ? notesFor(target.seat, target.idx) : { no: [], maybe: [] };
    return `<div class="ranks ${marking ? 'marking' : ''}">${RANKS.map((r, i) => {
      const rank = i + 1;
      const cls = note.no.includes(rank) ? 'no' : note.maybe.includes(rank) ? 'maybe' : '';
      const say = cls === 'no' ? `${r}: you ruled it out` : cls === 'maybe' ? `${r}: you think it likely` : r;
      return `<button class="${cls}" data-action="${marking ? 'mark' : 'rank'}" data-rank="${rank}"
        aria-label="${esc(say)}">${r}</button>`;
    }).join('')}</div>`;
  }

  // The notebook, open at one card. It is reachable whosever turn it is —
  // most of the reading happens while somebody else is thinking — and when a
  // guess is available from here, the bar under the table offers it.
  function notePanel() {
    const g = state.game;
    const { seat, idx } = ui.note;
    const card = g.seats[seat] && g.seats[seat].cards[idx];
    if (!card || card.faceUp) { ui.note = null; return ''; }
    const note = notesFor(seat, idx);
    const gone = missesAt(seat, idx);
    const said = [
      note.no.length ? `Not ${note.no.map((r) => RANKS[r - 1]).join(', not ')}` : '',
      note.maybe.length ? `Likely ${note.maybe.map((r) => RANKS[r - 1]).join(' or ')}` : '',
    ].filter(Boolean);
    return `
      <p class="prompt">Your note on ${esc(possessive(g.names[seat]))} ${ordinal(idx + 1)} card</p>
      <p class="sub">Tap once to rule a rank out, again to call it likely, again to rub it out. Nobody else sees this.</p>
      ${rankButtons({ seat, idx }, true)}
      ${said.length ? `<p class="sub note-said">${esc(said.join(' · '))}</p>` : ''}
      ${gone.length ? `<p class="sub">The table has already heard it is not ${esc(gone.join(', not '))}.</p>` : ''}
      <div class="actions-row">
        ${note.no.length || note.maybe.length ? '<button class="btn ghost" data-action="note-clear">Rub out</button>' : ''}
        <button class="btn ghost" data-action="note-close">Done</button>
      </div>`;
  }

  function actionPanel() {
    const g = state.game;
    const me = state.you.seat;
    const n = (s) => `<b>${esc(g.names[s])}</b>`;
    // The same, possessive. Taken from the name rather than from the markup,
    // which ends in a tag and never in an s.
    const nOwn = (s) => `<b>${esc(possessive(g.names[s]))}</b>`;
    const isHost = state.room.hostId === state.you.id;
    // Two people, one hand: worth saying out loud, because neither of them has
    // to wait for the other.
    const mate = playersAt(state.room, me).find((p) => p.id !== state.you.id);
    const shared = mate
      ? `<p class="sub">You and <b>${esc(mate.name)}</b> share this hand. You both see the same cards, and either of you can play it.</p>`
      : '';

    if (g.phase === 'arrange') {
      if (g.seats[me].locked) {
        const waiting = g.seats.map((s, i) => (s.locked ? null : g.names[i])).filter(Boolean);
        return `<p class="prompt">Locked in.</p><p class="sub">Waiting for ${esc(waiting.join(', '))}${DOTS}</p>${shared}`;
      }
      return `
        ${tip('arrange')}
        <p class="prompt">Arrange your cards</p>
        <p class="sub">Drag your cards into ascending order. Two cards of the same rank can go either way round, and an ace may sit anywhere; the row refuses any position the rules do not allow. Everyone will see your colours, never your ranks.</p>
        ${shared}
        <div class="actions-row">
          <button class="btn ghost" data-action="reset-order">Reset</button>
        </div>`;
    }

    if (g.phase === 'ended') {
      const r = g.result;
      const cls = r.winners.includes(me) ? 'win' : r.losers.includes(me) ? 'lose' : '';
      const headline = r.winners.includes(me) ? 'You win' : r.losers.includes(me) ? 'Busted' : 'Round over';
      return `
        <div class="result ${cls}">
          ${cls === 'win' ? '<p class="ornament">◆ ◇ ◆</p>' : ''}
          <p class="headline">${headline}</p>
          <p class="muted">${esc(r.text)}</p>
          ${cls === 'win' ? '<p class="ornament">◆ ◇ ◆</p>' : ''}
        </div>
        ${
          isHost
            ? `<div class="actions-row">
                <button class="btn" data-action="to-lobby">Back to lobby</button>
              </div>`
            : `<p class="sub" style="text-align:center;margin-top:10px">Waiting for the host to deal again${DOTS}</p>`
        }`;
    }

    // phase === 'play'
    // A power-up half-played owns the panel until it is finished or put back.
    if (ui.pu) return puPrompt();
    // Otherwise an open note does, whosever turn it is.
    if (ui.note) return notePanel();

    // Nobody is at the hand the table is waiting on. Left alone this is where
    // an evening ends: everybody sits looking at a row that will not move
    // until a dead phone comes back or the room expires.
    const atTurn = playersAt(state.room, g.turn);
    const turnAway = g.turn !== me && atTurn.length > 0 && atTurn.every((p) => !p.connected && !p.bot);
    if (turnAway) {
      return `
        <p class="prompt">${n(g.turn)} ${isAre(g.turn)} offline</p>
        <p class="sub">The table is waiting on a hand nobody is at. Skipping it only costs them this turn. No card turns over.</p>
        ${
          isHost
            ? '<div class="actions-row"><button class="btn" data-action="pass-turn">Pass their turn</button></div>'
            : '<p class="sub">The host can pass it.</p>'
        }`;
    }

    let body = '';
    const myTurn = g.turn === me;
    if (g.step === 'show') {
      const partner = g.partnerSeat;
      const activePartner = (g.turn + 2) % g.numSeats;
      const partnerAway = playersAt(state.room, activePartner).every((p) => !p.connected);
      if (partner === g.turn) {
        body = `
          <p class="prompt">Show ${n(g.turn)} one of your cards</p>
          <p class="sub">Click a face-down card in your row. Only your partner sees its rank.</p>
          <div class="actions-row"><button class="btn" data-action="skip-show">Show nothing</button></div>`;
      } else if (myTurn) {
        body = `<p class="prompt">Waiting for ${n(activePartner)} to show you a card${DOTS}</p>`;
        if (partnerAway) {
          body += `<div class="actions-row"><button class="btn" data-action="skip-show">Partner is offline: skip</button></div>`;
        }
      } else {
        body = `<p class="prompt">${n(activePartner)} ${isAre(activePartner)} showing ${n(g.turn)} a card${DOTS}</p>`;
      }
    } else if (g.step === 'guess') {
      if (myTurn) {
        if (ui.target) {
          const gone = missesAt(ui.target.seat, ui.target.idx);
          body = `
            <p class="prompt">${nOwn(ui.target.seat)} ${ordinal(ui.target.idx + 1)} card is a…</p>
            ${rankButtons(ui.target)}
            ${gone.length ? `<p class="sub">The table has already heard it is not ${esc(gone.join(', not '))}.</p>` : ''}
            <div class="actions-row">
              <button class="btn ghost" data-action="cancel-target">Pick a different card</button>
              <button class="btn ghost" data-action="note-open" data-seat="${ui.target.seat}" data-idx="${ui.target.idx}">Make a note</button>
            </div>`;
        } else {
          const pu = g.powerUps;
          const sent = pu && pu.forced !== null && pu.forced !== undefined
            ? `<p class="sub accent">This guess has to go at ${n(pu.forced)}.</p>`
            : '';
          const spare = pu && pu.spare
            ? `<p class="sub accent">${plural(pu.spare, 'wrong guess')} will not end your turn.</p>`
            : '';
          body = `
            ${tip('guess')}
            <p class="prompt">Your turn: guess a card</p>
            <p class="sub">Click one of ${g.teams ? "your opponents'" : "the other hands'"} face-down cards, then name a rank. Get it right and you go again; get it wrong and the turn simply passes.</p>
            ${sent}${spare}${shared}`;
        }
      } else {
        const house = playersAt(state.room, g.turn).some((p) => p.bot);
        body = `${tip('watch')}<p class="prompt">${n(g.turn)} ${isAre(g.turn)} ${house ? 'thinking' : 'guessing'}${DOTS}</p>`;
      }
    }

    return body;
  }

  // --- actions -------------------------------------------------------------
  function onCardClick(seat, idx) {
    const g = state.game;
    if (!g || g.phase !== 'play') return;
    const me = state.you.seat;
    const card = g.seats[seat].cards[idx];
    if (!card || card.faceUp) return;
    const want = ui.pu ? puWants() : null;
    if (want === 'card') {
      if (seat === me) return toast('Pick a card that is not your own.');
      return puPick('card', { seat, idx });
    }
    if (ui.pu) return;
    if (g.step === 'show' && g.partnerSeat === g.turn && seat === me) {
      send({ type: 'show', idx });
      return;
    }
    if (g.step === 'guess' && g.turn === me && g.seats[seat].team !== g.seats[me].team) {
      const pu = g.powerUps;
      if (pu && pu.shielded[seat]) return toast(`${g.names[seat]} is under a stakeout.`);
      if (pu && pu.forced !== null && pu.forced !== undefined && pu.forced !== seat) {
        return toast(`This guess has to go at ${g.names[pu.forced]}.`);
      }
      ui.note = null;
      ui.target = { seat, idx };
      render();
      return;
    }
    // Not a card you can play at, or not your turn to play at it: open the
    // notebook instead. Most of the reading of a table is done while somebody
    // else is thinking, and a card that did nothing at all when tapped was a
    // card with nothing to say for three turns out of four.
    if (seat === me) return;
    ui.target = null;
    ui.note = { seat, idx };
    render();
  }

  function act(action, d) {
    if (ui.openMenu && action !== 'dd-toggle' && action !== 'dd-pick') ui.openMenu = null;
    switch (action) {
      case 'copy-link':
        return shareRoom();
      case 'leave':
        return leaveRoom();
      case 'logo-leave':
        // Walking out mid-round is asked about; in a lobby or between rounds
        // the wordmark is simply the way out.
        return askLeave();
      case 'menu':
        return openMenu();
      case 'fullscreen':
        return toggleFullscreen();
      case 'tip-done':
        tipDone(d.tip);
        return render();
      case 'rejoin-cancel':
        // If the room answers after all, it is told straight away that we went.
        if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'leave' }));
        saveSession(null);
        halted = false;
        history.replaceState(null, '', '/cards');
        return render();
      case 'dd-toggle':
        ui.openMenu = ui.openMenu === d.dd ? null : d.dd;
        return render();
      case 'dd-pick':
        ui.openMenu = null;
        if (d.dd === 'first') send({ type: 'lobby:first', seat: d.value === '' ? null : Number(d.value) });
        return render();
      case 'seats':
        return send({ type: 'lobby:seats', seats: Number(d.seats) });
      case 'add-bot':
        return send({ type: 'lobby:bot', seat: Number(d.seat) });
      case 'bot-level':
        return send({ type: 'lobby:botLevel', level: d.level });
      case 'teams':
        return send({ type: 'lobby:teams', teams: d.teams === '1' });
      case 'shuffle':
        return send({ type: 'lobby:shuffle' });
      case 'pick-swap': {
        if (state.room.hostId !== state.you.id) return;
        if (!ui.swapPick) ui.swapPick = d.id;
        else if (ui.swapPick === d.id) ui.swapPick = null;
        else {
          send({ type: 'lobby:swap', a: ui.swapPick, b: d.id });
          ui.swapPick = null;
        }
        return render();
      }
      case 'move':
        if (!d.b) return;
        return send({ type: 'lobby:swap', a: d.a, b: d.b });
      case 'deal':
        return send({ type: 'lobby:deal', custom: d.custom === '1' });
      case 'kick':
        return send({ type: 'lobby:kick', id: d.id });
      case 'start':
        return send({ type: 'lobby:start' });
      case 'card':
        return onCardClick(Number(d.seat), Number(d.idx));
      case 'reset-order':
        ui.arrange = null;
        return render();
      case 'lock':
        return send({ type: 'arrange:lock', order: ui.arrange });
      case 'skip-show':
        return send({ type: 'show:skip' });
      case 'rank': {
        const rank = Number(d.rank);
        // The same row of ranks answers a guess and a power-up that wants one.
        if (ui.pu && puWants() === 'rank') return puPick('rank', rank);
        if (ui.target) {
          send({ type: 'guess', target: ui.target, rank });
          ui.target = null;
        }
        return;
      }
      case 'cancel-target':
        ui.target = null;
        return render();

      // The notebook. Marking a rank redraws the panel and the card, and
      // nothing goes anywhere near the socket.
      case 'mark': {
        if (!ui.note) return;
        markRank(ui.note.seat, ui.note.idx, Number(d.rank));
        return render();
      }
      case 'note-open':
        ui.target = null;
        ui.note = { seat: Number(d.seat), idx: Number(d.idx) };
        return render();
      case 'note-clear':
        if (ui.note) clearNote(ui.note.seat, ui.note.idx);
        return render();
      case 'note-guess':
        if (ui.note) { ui.target = ui.note; ui.note = null; }
        return render();
      case 'note-close':
        ui.note = null;
        return render();
      case 'pass-turn':
        return send({ type: 'turn:pass' });

      case 'pu-play':
        // Picking up a second one puts the first back.
        if (ui.pu && ui.pu.id === d.id) { ui.pu = null; return render(); }
        ui.target = null;
        return puBegin(d.id);
      case 'pu-hand':
        return puPick(d.what, Number(d.seat));
      case 'pu-cancel':
        ui.pu = null;
        return render();
      case 'test-switch':
        return send({ type: 'test:switch', seat: Number(d.seat) });
      case 'new-round':
        return send({ type: 'newRound' });
      case 'to-lobby':
        return send({ type: 'toLobby' });
    }
  }

  $('#app').addEventListener('change', (e) => {
    const el = e.target.closest('[data-change]');
    if (!el || !state) return;
    if (el.dataset.change === 'hand-size') send({ type: 'lobby:handSize', seat: Number(el.dataset.seat), size: Number(el.value) });
  });
  // Typing a hand size into a hand's row must not count as picking that row.
  $('#app').addEventListener(
    'click',
    (e) => {
      if (e.target.matches('input')) e.stopPropagation();
    },
    true,
  );
  // Anywhere else on the page closes an open menu.
  document.addEventListener(
    'click',
    (e) => {
      if (!ui.openMenu) return;
      if (e.target.closest(`.dropdown[data-dd="${ui.openMenu}"]`)) return;
      ui.openMenu = null;
      render();
    },
    true,
  );
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ui.openMenu) {
      ui.openMenu = null;
      render();
    }
  });

  $('#app').addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || (!state && el.dataset.action !== 'rejoin-cancel')) return;
    // Buttons nested inside a clickable <li> (kick inside pick-swap) win.
    e.stopPropagation();
    act(el.dataset.action, el.dataset);
  });

  // A card is a div rather than a button, because it has to be draggable and a
  // button fights that. So the two keys a button would answer to are wired up
  // by hand, and the whole game can be played without a pointer.
  $('#app').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
    const el = e.target.closest && e.target.closest('.card[role="button"]');
    if (!el || !state) return;
    e.preventDefault();
    act('card', el.dataset);
  });

  // --- home screen ---------------------------------------------------------
  const nameInput = $('#name');
  const codeInput = $('#code');
  const rerollBtn = $('#reroll');
  // Turn up without a name and the house deals you one. The roller next to the
  // box deals another; type over either and it is yours.
  nameInput.value = localStorage.getItem('thievery:name') || randomAlias();
  rerollBtn.addEventListener('click', () => {
    nameInput.value = randomAlias();
    rerollBtn.classList.remove('spun');
    void rerollBtn.offsetWidth;
    rerollBtn.classList.add('spun');
    nameInput.focus();
  });
  // A room reaches the page three ways: /cards/ABCD, which is what a share
  // link looks like now; ?code=ABCD, which is what one looked like before the
  // game moved off the root; and a bare /ABCD, which the server redirects
  // here but which costs nothing to keep reading. /logic is in the list for
  // the same reason — it is redirected, so the page never actually loads
  // there, but a pattern that quietly stops matching is worse than one line.
  const urlCode =
    new URLSearchParams(location.search).get('code') ||
    location.pathname.replace(/^\/(?:(?:cards|logic)\/?)?/, '');
  if (urlCode && /^[A-Za-z0-9]{4}$/.test(urlCode)) {
    codeInput.value = urlCode.toUpperCase();
    // Somebody followed an invite: joining it is the one thing they came to
    // do, so that is the button that gets the accent.
    $('#join').classList.add('primary');
    $('#create').classList.remove('primary');
  }

  function getName() {
    const name = nameInput.value.trim();
    if (!name) {
      toast('Enter a display name first');
      nameInput.focus();
      return null;
    }
    try {
      localStorage.setItem('thievery:name', name);
    } catch {}
    return name;
  }
  $('#create').addEventListener('click', () => {
    const name = getName();
    if (name) joinWith({ type: 'create', name });
  });
  $('#join').addEventListener('click', () => {
    const name = getName();
    const code = codeInput.value.trim().toUpperCase();
    if (!name) return;
    if (code.length !== 4) {
      toast('Room codes are 4 characters');
      codeInput.focus();
      return;
    }
    joinWith({ type: 'join', code, name });
  });
  codeInput.addEventListener('keydown', (e) => e.key === 'Enter' && $('#join').click());
  nameInput.addEventListener('keydown', (e) => e.key === 'Enter' && (codeInput.value ? $('#join') : $('#create')).click());

  // --- boot ----------------------------------------------------------------
  // A room you were already in is rejoined without being asked, unless the
  // link in the address bar points somewhere else.
  if (session && urlCode && session.code !== urlCode.toUpperCase()) saveSession(null);
  render();
  connect();
})();
