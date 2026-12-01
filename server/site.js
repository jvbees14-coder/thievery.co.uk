// ---------------------------------------------------------------------------
// The front hall — "/" and the card table it now points at.
//
// The site used to be a card table with a second room bolted to the side of
// it, reachable only by knowing the address. It is now a hall with doors off
// it: the table is one of them, at /cards, and the flashcards are another.
//
// Two things about the arrangement are deliberate and easy to undo by
// accident:
//
//   * The hall asks for a name. Everything it lists — what you have won, what
//     you have written, what your account says — belongs to somebody, so a
//     stranger is shown the door instead and never the menu.
//   * The table does not. /cards is open to anybody with a room code, exactly
//     as it always was: no account, no cookie, nothing kept. Signing in only
//     means the rounds you play are added up afterwards. Putting a login in
//     front of the table would break every link anybody has ever passed
//     round, and the game was never the thing that needed one.
//
// So this module answers for four shapes of address, and the store being out
// of reach closes only the first:
//
//   /            the menu, or the door, or a note saying the hall is shut
//   /cards…      the card game, whatever the store is doing
//   /logic…      where the game lived for a day; sent on to /cards
//   /api/site/…  the door, the menu's figures, and the members panel
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Accounts from './accounts.js';
import * as Cards from './cards.js';
import * as Door from './door.js';
import * as Stats from './stats.js';
import * as Store from './store.js';
import * as Flashcards from './flashcards.js';
import * as Battle from './battle.js';
import * as Switchhead from './switchhead.js';
import * as Mindmaps from './mindmaps.js';
import * as Maps from './maps.js';
import * as Daily from './daily.js';
import * as Decks from './decks.js';
import * as Lockup from './lockup.js';
import * as Universe from './universe.js';
import { send, fail, originOk, currentUser, requireUser, readBody } from './plumbing.js';
import { readView, render } from './views.js';
import * as Tools from './tools.js';
import * as Explainers from './explainers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// The menu is kept out of public/ for the same reason the flashcards room is:
// anything in there is served to anybody who asks for it by name, and a page
// listing what one member has won is not a page to leave lying in the open.
// The game page is the opposite and lives in public/ where it always has.
const views = {
  menu: readView('menu.html'),
  door: readView('menu-door.html'),
  closed: readView('menu-closed.html'),
  about: readView('about.html'),
  privacy: readView('privacy.html'),
  lockup: readView('lockup.html'),
  tools: Tools.indexPage(),
  styleguide: readView('styleguide.html'),
};
const PLAIN_PAGES = {
  '/about': views.about,
  '/privacy': views.privacy,
  // Lockup is a game rather than a page of words, but it is the same to the
  // server: one view, no account, nothing read from the ledger. All of it
  // runs in the browser out of public/lockup.js.
  '/lockup': views.lockup,
  '/tools': views.tools,
  '/styleguide': views.styleguide,
};

// --- the card table --------------------------------------------------------

// A room code is four characters from an alphabet that holds nothing anybody
// could misread. The server picks them; this only has to recognise one in an
// address, and it is deliberately case-blind because people type links out by
// hand and rarely hold the shift key while they do it.
export const ROOM_CODE_RE = /^[A-Za-z0-9]{4}$/;

// The one page the game is played on. Read on every request rather than held
// in memory: a room code in the address bar has to reach today's markup, and
// this is exactly what the catch-all it replaces used to do.
function serveGame(req, res, isRoom) {
  fs.readFile(path.join(PUBLIC_DIR, 'cards.html'), (err, html) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "frame-ancestors 'none'",
      // /cards is the page worth indexing. A room code is not: every room is
      // the same markup and the code stops working within the hour.
      ...(isRoom ? { 'X-Robots-Tag': 'noindex, follow' } : {}),
    });
    res.end(render(String(html)));
  });
}

const redirect = (res, to, status = 302) => {
  res.writeHead(status, { Location: to, 'Cache-Control': 'no-store' });
  res.end();
};

// --- what the menu is told -------------------------------------------------

// The battle record keeps its per-deck rows by id, because an id is what does
// not change. The page wants names, and wants them best first, so they are
// put together here — along with the one figure the rows are for, which deck
// somebody is best at. A deck needs a few cards behind it before it can be
// anybody's best: one lucky answer is not a subject.
const BEST_DECK_MIN_CARDS = 5;

function battleDecks(rows = {}) {
  const names = new Map(Decks.catalog().map((d) => [d.id, d.name]));
  const list = Object.entries(rows)
    .map(([id, r]) => ({
      id,
      name: id === 'mine' ? 'Your own flashcards' : names.get(id) || 'A retired deck',
      matches: r.matches,
      cards: r.cards,
      average: r.cards ? r.points / r.cards : 0,
    }))
    .sort((a, b) => b.cards - a.cards);
  const ranked = list.filter((d) => d.cards >= BEST_DECK_MIN_CARDS).sort((a, b) => b.average - a.average);
  return { decks: list, bestDeck: ranked[0] || null, bestDeckMin: BEST_DECK_MIN_CARDS };
}

function snapshot(user) {
  const cards = Cards.cardsOf(user.id);
  const play = Stats.forUser(user.id);
  return {
    user: Accounts.publicUser(user),
    play,
    // Enough of the collection for a tile to say something true about it.
    // The cards themselves are the flashcards room's business.
    collection: {
      count: cards.length,
      worth: cards.reduce((n, c) => n + c.value, 0),
      limit: Cards.CARDS_PER_USER,
    },
    // Enough of the battle room for a tile to say something true about it.
    // `owned` is the collection, not the record: it is what decides whether a
    // battle on your own cards is open to you at all, so the menu can say
    // which of the two kinds you are ready for rather than sending you to a
    // lobby to find out. It is deliberately not called `cards` — the record
    // already has a `cards`, meaning how many you have answered, and one
    // field standing for both figures is a tile that lies about one of them.
    battle: {
      ...play.battle,
      ...battleDecks(play.battle.decks),
      owned: cards.length,
      rooms: Battle.openRooms(),
      // Today's ten, and how this account stands on them.
      daily: Daily.forUser(user.id),
    },
    // Switchhead's record, and how many rooms are open, for its tile.
    switchhead: { ...play.switchhead, rooms: Switchhead.openRooms() },
    // How many mind maps, and nothing about what is in them.
    mindmaps: { count: Maps.ofUser(user.id).length },
    // Pocket Universe's tile: today's puzzle solved or not, and the streak.
    universe: Universe.forUser(user.id),
    // A tile that leads somewhere shut should say so before it is pressed.
    rooms: {
      flashcards: Flashcards.isOpen(),
      battle: Battle.isOpen(),
      switchhead: Switchhead.isOpen(),
      mindmaps: Mindmaps.isOpen(),
    },
  };
}

// --- the page --------------------------------------------------------------

function servePage(req, res) {
  const user = currentUser(req);
  const html = user ? views.menu : views.door;
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "frame-ancestors 'none'",
    // The door describes the site and is worth having in an index. A menu
    // with somebody's figures on it is not.
    'X-Robots-Tag': user ? 'noindex, nofollow' : 'index, follow',
  });
  res.end(html);
}

// The hall cannot ask for a name it has no way of checking. Rather than let
// everybody in or nobody, it says what has happened and points at the one
// part of the site that never needed the ledger in the first place.
function serveClosed(req, res) {
  res.writeHead(503, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Retry-After': '120',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  res.end(views.closed);
}

// --- the switchboard -------------------------------------------------------

/**
 * Handle a request for the hall or the table. Returns true if it took the
 * request, so the room server knows to stop looking for a file to serve.
 *
 * Called before the static block, which serves anything in public/ by name —
 * so /cards must be decided here, or the game page would be reachable at two
 * addresses and only one of them would know about room codes.
 */
export function handle(req, res, url) {
  const pathname = url.pathname;
  const isApi = pathname === '/api/site' || pathname.startsWith('/api/site/');
  const isHall = pathname === '/' || pathname === '';
  const isGame = pathname === '/cards' || pathname.startsWith('/cards/');
  // The game answered at /logic for a day before it was named properly, and
  // room links were shared in that day. Whatever shape they were, the tail is
  // the same on both sides, so the whole of it is handed straight over and
  // the block below decides whether it was a room code.
  const wasGame = pathname === '/logic' || pathname.startsWith('/logic/');
  // About, Privacy, the tools and the style guide are plain pages that need
  // nothing from the ledger, so they are answered before anything that does,
  // and stay up in an outage. The style guide is for whoever maintains the
  // site: it is not linked, and asks not to be indexed.
  // How it works is the same kind of page, and the address is written
  // without a trailing slash, like /tools; the other spelling is sent there.
  if (pathname === '/how-it-works/') {
    redirect(res, `/how-it-works${url.search}`, 301);
    return true;
  }
  const plain =
    PLAIN_PAGES[pathname] ||
    (pathname.startsWith('/tools/') && Tools.toolPage(pathname.slice(7))) ||
    (pathname.startsWith('/how-it-works') && Explainers.pageFor(pathname));
  if (plain) {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "frame-ancestors 'none'",
      ...(pathname === '/styleguide' ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
    });
    res.end(plain);
    return true;
  }
  if (!isApi && !isHall && !isGame && !wasGame) return false;

  const method = req.method;

  if (wasGame) {
    redirect(res, `/cards${pathname.slice('/logic'.length)}`, 301);
    return true;
  }

  // --- the table, first, because none of it depends on the ledger
  if (isGame) {
    if (method !== 'GET' && method !== 'HEAD') {
      send(res, 405, { error: 'Method not allowed.' });
      return true;
    }
    const rest = pathname.slice('/cards'.length).replace(/^\/+/, '');
    if (!rest) {
      serveGame(req, res, false);
      return true;
    }
    // One extra segment, and only if it could be a room code. Anything else
    // under here is somebody guessing, and is sent back to the table rather
    // than served a page that will ignore the address it arrived at.
    if (rest.includes('/') || !ROOM_CODE_RE.test(rest)) {
      redirect(res, '/cards');
      return true;
    }
    serveGame(req, res, true);
    return true;
  }

  // --- the hall
  if (!Store.available()) {
    if (isApi) send(res, 503, { error: 'Accounts are unavailable right now. Nothing has been lost.' });
    else serveClosed(req, res);
    return true;
  }

  if (isHall) {
    if (method !== 'GET' && method !== 'HEAD') {
      send(res, 405, { error: 'Method not allowed.' });
      return true;
    }
    // A link shared before the game moved: /?code=ABCD. Sent on rather than
    // dropped, because somebody is holding that link and expects a table.
    const code = url.searchParams.get('code');
    if (code && ROOM_CODE_RE.test(code)) {
      redirect(res, `/cards/${code.toUpperCase()}`, 301);
      return true;
    }
    servePage(req, res);
    return true;
  }

  if (method !== 'GET' && !originOk(req)) {
    send(res, 403, { error: 'That request came from somewhere else.' });
    return true;
  }

  const done = (promise) => {
    Promise.resolve(promise).catch((err) => {
      if (!res.headersSent) fail(res, err);
    });
  };

  // Percent-encoding off the wire can be malformed, and decoding it then
  // throws. This runs before the promise below catches anything, so an
  // unguarded decode here is an exception with nothing underneath it to land
  // on — which takes the whole process, card game and all.
  let head, a, b, c;
  try {
    [head, a, b, c] = pathname
      .replace(/^\/api\/site\/?/, '')
      .split('/')
      .map((s) => decodeURIComponent(s || ''));
  } catch {
    send(res, 400, { error: 'That address will not decode.' });
    return true;
  }

  done(
    (async () => {
      if (head === 'register' && method === 'POST') return Door.register(req, res, snapshot);
      if (head === 'login' && method === 'POST') return Door.login(req, res, snapshot);
      if (head === 'logout' && method === 'POST') return Door.logout(req, res);
      if (head === 'account' && method === 'POST') return Door.account(req, res, snapshot);
      if (head === 'account' && method === 'DELETE') return Flashcards.deleteOwnAccount(req, res);
      if (head === 'me' && method === 'GET') return send(res, 200, snapshot(requireUser(req)));

      // A game of Lockup has ended in somebody's browser, and they are signed
      // in. The figure is the page's word for it, so the only thing checked
      // is that it is a figure the game could have reached; see stats.js for
      // why that is enough for what it is used for.
      if (head === 'lockup' && !a && method === 'POST') {
        const user = requireUser(req);
        const { waves, room = '', stopped = 0 } = await readBody(req);
        if (!Number.isInteger(waves) || waves < 0 || waves > Stats.LOCKUP_MAX_WAVES) {
          return send(res, 400, { error: `Waves must be a whole number from 0 to ${Stats.LOCKUP_MAX_WAVES}.` });
        }
        if (room !== '' && !Lockup.ROOM_IDS.includes(room)) return send(res, 400, { error: 'No such room.' });
        if (!Number.isInteger(stopped) || stopped < 0 || stopped > 100000) return send(res, 400, { error: 'Thieves stopped must be a whole number.' });
        Stats.recordLockup(user.id, { waves, room, stopped });
        return send(res, 200, { lockup: Stats.forUser(user.id).lockup });
      }

      // The daily table's board. Anybody may read it. To be on it, a member
      // sends the moves of a finished game and they are played back through
      // the rules (lockup.js): the board holds what that found, never what
      // the page said. The first finished game of the day is the one kept.
      if (head === 'lockup' && a === 'daily' && method === 'GET') {
        const viewer = currentUser(req);
        return send(res, 200, Lockup.today(viewer ? viewer.id : null));
      }
      if (head === 'lockup' && a === 'daily' && method === 'POST') {
        const user = requireUser(req);
        const key = Lockup.todayKey();
        if (Lockup.hasPlayed(user.id, key)) return send(res, 200, { counted: false, ...Lockup.today(user.id) });
        const { moves } = await readBody(req);
        // A game begun before midnight and finished after it was dealt
        // yesterday's cards, so yesterday's table is tried before it is
        // called a list nobody could have played.
        let day = key;
        let result = await Lockup.playBack(user.id, day, moves);
        if (!result.ok && !result.busy) {
          const before = Lockup.todayKey(Date.now() - 86_400_000);
          if (!Lockup.hasPlayed(user.id, before)) {
            const again = await Lockup.playBack(user.id, before, moves);
            if (again.ok) { result = again; day = before; }
          }
        }
        if (result.busy) return send(res, 503, { error: 'The board is busy. Your game is not lost: try again in a moment.' });
        if (!result.ok) return send(res, 400, { error: 'That game could not be played back, so it is not on the board.' });
        const counted = Lockup.record(user.id, day, result);
        if (counted) Stats.recordLockup(user.id, { waves: result.waves, room: Lockup.ROOM_IDS[Lockup.tableFor(day).room], stopped: result.stopped, daily: true });
        return send(res, 200, { counted: counted && day === key, result: { waves: result.waves, kept: result.kept }, ...Lockup.today(user.id) });
      }

      // Pocket Universe's daily puzzle (universe.js). Anybody may read the
      // board. To be on it, a member sends the moves of a solve and they are
      // replayed through the game's own physics; the board holds what that
      // found. A solve begun before midnight is tried against yesterday too.
      if (head === 'universe' && a === 'daily' && method === 'GET') {
        const viewer = currentUser(req);
        return send(res, 200, Universe.today(viewer ? viewer.id : null));
      }
      if (head === 'universe' && a === 'daily' && method === 'POST') {
        const user = requireUser(req);
        const { day = '', actions } = await readBody(req);
        const key = Universe.todayKey(), before = Universe.todayKey(Date.now() - 86_400_000);
        if (day !== key && day !== before) return send(res, 400, { error: 'That was another day\'s puzzle, so it is not on today\'s board.' });
        if (Universe.hasSolved(user.id, day)) return send(res, 200, { counted: false, ...Universe.today(user.id) });
        const result = await Universe.replay(user.id, day, actions);
        if (result.busy) return send(res, 503, { error: 'The board is busy. Your solve is not lost: try again in a moment.' });
        if (!result.ok || !result.won) return send(res, 400, { error: 'That solve could not be played back, so it is not on the board.' });
        const counted = Universe.record(user.id, day, result);
        return send(res, 200, { counted: counted && day === key, result: { moves: result.moves, ticks: result.ticks }, ...Universe.today(user.id) });
      }

      // Pocket Universe's public gallery (universe.js). Anybody may browse it
      // and load from it; publishing, liking and reporting need an account.
      // An entry can be taken down by whoever published it, or by the admin.
      if (head === 'universe' && a === 'gallery') {
        const viewer = currentUser(req);
        if (!b && method === 'GET') return send(res, 200, Universe.list(viewer, { sort: url.searchParams.get('sort'), offset: url.searchParams.get('offset') }));
        if (!b && method === 'POST') {
          const user = requireUser(req);
          const id = Universe.publish(user, await readBody(req));
          return send(res, 200, { id, ...Universe.list(user) });
        }
        const id = b, verb = c;
        if (id && !verb && method === 'GET') return send(res, 200, Universe.get(viewer, id));
        if (id && !verb && method === 'DELETE') return send(res, 200, Universe.remove(requireUser(req), id));
        if (id && verb === 'like' && method === 'POST') return send(res, 200, Universe.like(requireUser(req), id));
        if (id && verb === 'report' && method === 'POST') return send(res, 200, Universe.report(requireUser(req), id));
        if (id && verb === 'keep' && method === 'POST') return send(res, 200, Universe.keep(requireUser(req), id));
        if (id && verb === 'feature' && method === 'POST') return send(res, 200, Universe.feature(requireUser(req), id));
      }

      // The members panel. Accounts belong to the whole site rather than to
      // the flashcards room, so the admin can reach them from the hall; the
      // handlers are the flashcards panel's own, and answer 404 to anybody
      // who is not the admin, exactly as they do there.
      if (head === 'admin' && a === 'users') {
        if (!b && method === 'GET') return Flashcards.adminOverview(req, res);
        if (b && method === 'GET') return Flashcards.adminUser(req, res, b);
        if (b && method === 'POST') return Flashcards.adminPatchUser(req, res, b);
        if (b && method === 'DELETE') return Flashcards.adminDeleteUser(req, res, b);
      }
      send(res, 404, { error: 'No such thing.' });
    })()
  );
  return true;
}
