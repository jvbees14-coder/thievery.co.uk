// ---------------------------------------------------------------------------
// /flashcards — the routes.
//
// Everything the browser can ask for lives here: the door, the collection,
// the trading post and the panel behind it. The room server hands this module
// any request whose path begins /flashcards or /api/flashcards, and gets back
// a promise that resolves once the reply has been written.
//
// Three habits run through all of it:
//
//   * Nothing is trusted from the browser except the session cookie, and that
//     is only trusted because the server hashed it.
//   * Every handler that changes something re-reads the card or the account
//     from the store and checks who owns it. An id in a request body is a
//     suggestion, never an authorisation.
//   * The page itself is only assembled for somebody signed in. A logged-out
//     visitor is served the door instead — the app's markup never reaches
//     them, so there is no shell to poke at.
// ---------------------------------------------------------------------------

import * as Accounts from './accounts.js';
import * as Cards from './cards.js';
import * as Trading from './trading.js';
import * as Sections from './sections.js';
import * as Maps from './maps.js';
import * as Daily from './daily.js';
import * as Lockup from './lockup.js';
import * as Universe from './universe.js';
import * as Review from './review.js';
import * as Porting from './porting.js';
import * as Door from './door.js';
import * as Stats from './stats.js';
import { data, touch } from './store.js';
import * as Store from './store.js';
import { readView } from './views.js';
import * as R2 from './r2.js';
import { send, fail, readBody, cookies, originOk, currentUser, requireUser, requireAdmin, clientIp, sessionCookie } from './plumbing.js';


// The app's markup is kept out of public/ on purpose: anything in there is
// served to anyone who asks for it by name, and this is the one page on the
// site that has to be earned.
const views = {
  app: readView('flashcards.html'),
  door: readView('flashcards-door.html'),
  closed: readView('flashcards-closed.html'),
};

// --- when the room cannot open ---------------------------------------------
//
// The flashcards keep their ledger somewhere else — a bucket, or a file — and
// that somewhere else can be unreachable or misconfigured. Two things must
// both be true when it is:
//
//   * Nothing is written. An empty document saved over a full one is the one
//     mistake here that cannot be undone.
//   * The rest of the site carries on. The card game keeps nothing and needs
//     none of this; taking the tables down because a bucket is unreachable
//     would be a far bigger outage than the problem deserves.
//
// So a failure closes this room and only this room: every address under
// /flashcards answers 503, and the game is untouched.

let outage = null; // { reason } while the room is shut

export const isOpen = () => !outage;

// --- what may this account touch -------------------------------------------

function ownCard(user, id) {
  const card = Cards.byId(String(id || ''));
  if (!card || card.ownerId !== user.id) throw Object.assign(new Error('No such card.'), { status: 404 });
  return card;
}

// --- what a signed-in browser is told --------------------------------------

function collectionFor(user) {
  const cards = Cards.cardsOf(user.id).sort((a, b) => b.created - a.created);
  const worth = cards.reduce((n, c) => n + c.value, 0);
  const byRarity = {};
  for (const r of Cards.RARITIES) byRarity[r] = 0;
  for (const c of cards) byRarity[c.rarity] += 1;
  return {
    cards: cards.map((c) => ({ ...Cards.publicCard(c, user.id), deck: Sections.sectionOf(c)?.id || null })),
    decks: Sections.listFor(user.id),
    stats: { count: cards.length, worth, byRarity, limit: Cards.CARDS_PER_USER },
    // What the schedule makes of them today: how many are due, and when the
    // next ones come round (review.js).
    review: Review.summary(user.id, cards),
  };
}

function snapshot(user) {
  return {
    user: Accounts.publicUser(user),
    ...collectionFor(user),
    pool: Trading.publicPool(user.id),
    trades: Trading.tradesFor(user.id),
    rarities: Cards.RARITY,
    limits: {
      front: Cards.FRONT_MAX,
      back: Cards.BACK_MAX,
      hint: Cards.HINT_MAX,
      category: Cards.CATEGORY_MAX,
      tags: Cards.TAGS_MAX,
      tag: Cards.TAG_MAX,
      deckName: Sections.NAME_MAX,
    },
  };
}

// --- cards -----------------------------------------------------------------

async function handleAppraise(req, res) {
  requireUser(req);
  const body = await readBody(req);
  const craft = Cards.craftScore(body);
  // The craft mark is shown while typing, because it is earned and knowable.
  // The rarity is not: it is rolled against a seed that does not exist until
  // the card is struck, so all the form can honestly show is the odds.
  send(res, 200, {
    craft: craft.total,
    parts: craft.parts,
    odds: Cards.rarityOdds(craft.total),
    range: {
      low: Cards.valueFor(craft.total, 'common', 'floor'),
      high: Cards.valueFor(craft.total, 'legendary', 'ceiling'),
    },
  });
}

async function handleCreateCard(req, res) {
  const user = requireUser(req);
  const body = await readBody(req);
  // The deck is checked before the card is struck, so a bad one refuses the
  // whole thing rather than leaving a card made and unfiled.
  if (body.deck) Sections.own(user.id, body.deck);
  const card = Cards.createCard(user, body);
  if (body.deck) Sections.file(user, card, body.deck);
  send(res, 200, { card: { ...Cards.publicCard(card, user.id), deck: Sections.sectionOf(card)?.id || null }, ...snapshot(user) });
}

async function handleEditCard(req, res, id) {
  const user = requireUser(req);
  const card = ownCard(user, id);
  if (card.pooled) throw Object.assign(new Error('Take it off the table before you re-cut it.'), { status: 400 });
  const body = await readBody(req);
  if (body.deck) Sections.own(user.id, body.deck);
  Cards.editCard(card, body);
  if (body.deck !== undefined) Sections.file(user, card, body.deck);
  send(res, 200, { card: { ...Cards.publicCard(card, user.id), deck: Sections.sectionOf(card)?.id || null }, ...snapshot(user) });
}

// --- in and out, as a file ---------------------------------------------------

// A member's cards as a file to keep: CSV, which comes back in whole, or the
// tab-separated text Anki imports (porting.js). Oldest first, so the file
// reads in the order the cards were written.
function handleExport(req, res, url) {
  const user = requireUser(req);
  const anki = url.searchParams.get('format') === 'anki';
  const rows = Cards.cardsOf(user.id)
    .sort((a, b) => a.created - b.created)
    .map((c) => {
      const s = Sections.sectionOf(c);
      const parent = s && s.parentId ? Sections.byId(s.parentId) : null;
      return {
        front: c.front,
        back: c.back,
        hint: c.hint || '',
        category: c.category || '',
        deck: parent ? parent.name : s ? s.name : '',
        sub: parent ? s.name : '',
      };
    });
  const day = new Date().toISOString().slice(0, 10);
  res.writeHead(200, {
    'Content-Type': `${anki ? 'text/plain' : 'text/csv'}; charset=utf-8`,
    'Content-Disposition': `attachment; filename="thievery-flashcards-${day}.${anki ? 'txt' : 'csv'}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  // The mark at the front of the CSV is what tells a spreadsheet the file
  // is UTF-8 rather than whatever it would otherwise guess.
  res.end(anki ? Porting.toAnki(rows) : '\uFEFF' + Porting.toCsv(rows));
}

// Cards brought in from a file. Every row goes through createCard, exactly
// as a card typed into the form does, so each is appraised, rolled and
// counted against the collection's limit like any other. A row that cannot
// be a card is skipped and said, with its line, and the rest still come in:
// one bad line in two hundred should not cost the other hundred and
// ninety-nine. A row whose front and back the member already holds is
// skipped too, so the same file brought twice is not the collection doubled.
async function handleImport(req, res) {
  const user = requireUser(req);
  const body = await readBody(req);
  if (body.deck) Sections.own(user.id, body.deck);
  const rows = Porting.parse(body.text);

  const same = (front, back) => `${front}\u001f${back}`.toLowerCase();
  const held = new Set(Cards.cardsOf(user.id).map((c) => same(c.front, c.back)));

  // A row that names a deck goes in it, and the deck is made if it is not
  // there. Names are matched as the member would read them: case aside.
  const made = new Map();
  const sectionNamed = (name, parentId) => {
    const key = `${parentId || ''}/${name.toLowerCase()}`;
    if (made.has(key)) return made.get(key);
    const found = Sections.ofUser(user.id).find((s) => (s.parentId || null) === parentId && s.name.toLowerCase() === name.toLowerCase());
    const section = found || Sections.create(user, { name, parentId });
    made.set(key, section);
    return section;
  };
  const whereFor = (row) => {
    if (!row.deck) return body.deck || '';
    const deck = sectionNamed(row.deck, null);
    return row.sub ? sectionNamed(row.sub, deck.id).id : deck.id;
  };

  let count = 0;
  const skipped = [];
  for (const row of rows) {
    try {
      if (!row.front || !row.back) throw new Error('It needs a front and a back.');
      if (held.has(same(row.front, row.back))) throw new Error('You already have this card.');
      const where = whereFor(row);
      const card = Cards.createCard(user, { front: row.front, back: row.back, hint: row.hint, category: row.category });
      if (where) Sections.file(user, card, where);
      held.add(same(card.front, card.back));
      count += 1;
    } catch (err) {
      skipped.push({ line: row.line, front: row.front.slice(0, 60), reason: err.status === 400 || !err.status ? err.message : 'It could not be made.' });
    }
  }
  send(res, 200, { made: count, skipped, ...snapshot(user) });
}

// --- decks and sub-decks ----------------------------------------------------

async function handleCreateDeck(req, res) {
  const user = requireUser(req);
  const body = await readBody(req);
  const section = Sections.create(user, { name: body.name, parentId: body.parentId || null });
  send(res, 200, { deck: { id: section.id, name: section.name, parentId: section.parentId }, ...snapshot(user) });
}

async function handleRenameDeck(req, res, id) {
  const user = requireUser(req);
  const body = await readBody(req);
  Sections.rename(user, id, body.name);
  send(res, 200, snapshot(user));
}

function handleDeleteDeck(req, res, id) {
  const user = requireUser(req);
  Sections.remove(user, id);
  send(res, 200, snapshot(user));
}

function handleDeleteCard(req, res, id) {
  const user = requireUser(req);
  const card = ownCard(user, id);
  if (card.pooled) throw Object.assign(new Error('Take it off the table first.'), { status: 400 });
  Cards.deleteCard(card);
  send(res, 200, snapshot(user));
}

// --- the trading post ------------------------------------------------------

async function handleOffer(req, res) {
  const user = requireUser(req);
  const body = await readBody(req);
  const card = ownCard(user, body.id);
  const settled = Trading.offer(user, card);
  // Only the trades this person was part of are worth reporting back; the
  // offer may well have settled two other people's cards on its way through.
  const mine = settled.filter((t) => t.a.userId === user.id || t.b.userId === user.id);
  send(res, 200, { settled: mine.length, ...snapshot(user) });
}

async function handleWithdraw(req, res) {
  const user = requireUser(req);
  const body = await readBody(req);
  const card = ownCard(user, body.id);
  Trading.withdraw(user, card);
  send(res, 200, snapshot(user));
}

// --- the panel -------------------------------------------------------------
//
// The four that deal with accounts are exported, because an account is not a
// flashcards thing: the front hall's members panel answers through these same
// handlers, so there is one set of rules about who may be renamed or
// suspended rather than two that drift apart.

export function adminOverview(req, res) {
  requireAdmin(req);
  const db = data();
  const cards = Object.values(db.cards);
  const byRarity = {};
  for (const r of Cards.RARITIES) byRarity[r] = 0;
  for (const c of cards) byRarity[c.rarity] += 1;
  send(res, 200, {
    users: Accounts.allUsers()
      .map((u) => {
        const theirs = Cards.cardsOf(u.id);
        return {
          id: u.id,
          username: u.username,
          displayName: u.displayName,
          created: u.created,
          lastSeen: u.lastSeen,
          disabled: !!u.disabled,
          note: u.note || '',
          admin: Accounts.isAdmin(u),
          cards: theirs.length,
          worth: theirs.reduce((n, c) => n + c.value, 0),
          pooled: theirs.filter((c) => c.pooled).length,
          mythics: theirs.filter((c) => c.rarity === 'mythic').length,
        };
      })
      .sort((a, b) => b.created - a.created),
    stats: {
      accounts: Accounts.allUsers().length,
      cards: cards.length,
      minted: db.mints,
      pooled: db.pool.length,
      trades: db.trades.length,
      worth: cards.reduce((n, c) => n + c.value, 0),
      byRarity,
    },
    trades: Trading.allTrades(60),
  });
}

export function adminUser(req, res, id) {
  requireAdmin(req);
  const user = Accounts.byId(id);
  if (!user) throw Object.assign(new Error('No such account.'), { status: 404 });
  const theirs = Cards.cardsOf(user.id).sort((a, b) => b.created - a.created);
  send(res, 200, {
    account: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      created: user.created,
      lastSeen: user.lastSeen,
      disabled: !!user.disabled,
      note: user.note || '',
      admin: Accounts.isAdmin(user),
      sessions: Object.values(data().sessions).filter((s) => s.userId === user.id).length,
    },
    play: Stats.forUser(user.id),
    // The admin sees the whole card, backs included — that is the point of a
    // panel that can put things right.
    cards: theirs.map((c) => ({ ...Cards.publicCard(c, user.id), back: c.back, ownerId: c.ownerId })),
    trades: Trading.tradesFor(user.id, 30),
  });
}

export async function adminPatchUser(req, res, id) {
  const admin = requireAdmin(req);
  const user = Accounts.byId(id);
  if (!user) throw Object.assign(new Error('No such account.'), { status: 404 });
  const body = await readBody(req);

  if (body.displayName != null) {
    const name = String(body.displayName).trim().slice(0, 24);
    if (!name) throw Object.assign(new Error('A display name cannot be empty.'), { status: 400 });
    user.displayName = name;
  }
  if (body.username != null && String(body.username).toLowerCase() !== user.username) {
    // The admin may hand out reserved names; nobody else may take one.
    const problem = Accounts.usernameProblem(body.username, { allowReserved: true, except: user.id });
    if (problem) throw Object.assign(new Error(problem), { status: 400 });
    if (Accounts.isAdmin(user)) {
      throw Object.assign(new Error('Renaming the admin account would lock you out; change THIEVERY_ADMIN_USERNAME instead.'), { status: 400 });
    }
    user.username = String(body.username).trim().toLowerCase();
  }
  if (body.note != null) user.note = String(body.note).slice(0, 500);
  if (body.disabled != null) {
    if (Accounts.isAdmin(user) && body.disabled) {
      throw Object.assign(new Error('The admin account cannot suspend itself.'), { status: 400 });
    }
    user.disabled = !!body.disabled;
    if (user.disabled) Accounts.endAllSessions(user.id);
  }
  if (body.password) {
    await Accounts.setPassword(user, body.password);
    // A password the admin set is a password the account holder has not
    // chosen, so every existing key to it is thrown away.
    Accounts.endAllSessions(user.id, user.id === admin.id ? cookies(req)[Accounts.SESSION_COOKIE] : null);
  }
  if (body.signOut) Accounts.endAllSessions(user.id, user.id === admin.id ? cookies(req)[Accounts.SESSION_COOKIE] : null);
  touch();
  adminUser(req, res, id);
}

export function adminDeleteUser(req, res, id) {
  requireAdmin(req);
  const user = Accounts.byId(id);
  if (!user) throw Object.assign(new Error('No such account.'), { status: 404 });
  if (Accounts.isAdmin(user)) throw Object.assign(new Error('The admin account cannot delete itself.'), { status: 400 });
  removeAccount(user);
  adminOverview(req, res);
}

/**
 * An account and everything that hangs off it, gone. The one place that
 * decides what "everything" is, whether the admin asked or the member did.
 */
function removeAccount(user) {
  // The cards go with it. Leaving them ownerless would break the trading post
  // and leaving them in the pool would offer cards nobody can be paid for.
  for (const card of Cards.cardsOf(user.id)) Cards.deleteCard(card);
  Accounts.endAllSessions(user.id);
  delete data().users[user.id];
  // And so does the record of how they played. An account that is gone must
  // not leave a row behind keyed to an id nothing will ever look up again.
  delete data().stats[user.id];
  Daily.removeAllFor(user.id);
  Lockup.removeAllFor(user.id);
  Universe.removeAllFor(user.id);
  Review.removeAllFor(user.id);
  Sections.removeAllFor(user.id);
  Maps.removeAllFor(user.id);
  touch();
}

/**
 * A member closing their own account. They prove it is them with their
 * password, as for any other change that matters, and type their username so
 * nobody does it by a slip of the thumb. The admin account is refused, for the
 * same reason the admin cannot delete it from the panel: it is named by the
 * environment and would only be made again on the next boot.
 */
export async function deleteOwnAccount(req, res) {
  const user = requireUser(req);
  const body = await readBody(req);
  if (Accounts.isAdmin(user)) throw Object.assign(new Error('The admin account can’t be closed.'), { status: 400 });
  if (String(body.confirm || '').trim().toLowerCase() !== user.username) {
    throw Object.assign(new Error('Type your username exactly to confirm.'), { status: 400 });
  }
  try {
    await Accounts.authenticate({ username: user.username, password: body.currentPassword, ip: clientIp(req) });
  } catch (err) {
    // Not a 401: the page would take that for a dead session and leave.
    if (err.status === 401) throw Object.assign(new Error('That is not your current password.'), { status: 403 });
    throw err;
  }
  removeAccount(user);
  send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
}

async function adminMythic(req, res) {
  const admin = requireAdmin(req);
  const body = await readBody(req);

  // "to" is either a username or the word random. Random means a random
  // account that is not the admin's own — a mythic the house keeps is not a
  // mythic anybody will ever see.
  let recipient;
  if (!body.to || String(body.to) === 'random') {
    const candidates = Accounts.allUsers().filter((u) => !u.disabled && u.id !== admin.id);
    if (!candidates.length) throw Object.assign(new Error('There is nobody to give it to.'), { status: 400 });
    recipient = candidates[Math.floor(Math.random() * candidates.length)];
  } else {
    recipient = Accounts.findByUsername(body.to) || Accounts.byId(String(body.to));
    if (!recipient) throw Object.assign(new Error(`No account called "${body.to}".`), { status: 404 });
  }

  const card = Cards.mintMythic(recipient, body, {
    value: body.value === '' || body.value == null ? null : Number(body.value),
    mintedBy: String(body.mintedBy || 'The House').slice(0, 24),
  });
  send(res, 200, {
    card: { ...Cards.publicCard(card, recipient.id), back: card.back },
    to: { id: recipient.id, username: recipient.username, displayName: recipient.displayName },
  });
}

// The text of a card, as the panel may rewrite it. Anything outside this list
// is either the card's identity (its mint number, its seed) or settled further
// down by hand.
const CARD_TEXT = ['front', 'back', 'hint', 'category', 'tags', 'title', 'flavour'];

/**
 * Put a card right. The house may rewrite it, overrule the roll, name its own
 * price and move it between collections, in that order: each step is allowed
 * to undo the worth the step above it worked out, so the last number the admin
 * actually typed is the one that sticks.
 */
async function adminPatchCard(req, res, id) {
  requireAdmin(req);
  const card = Cards.byId(id);
  if (!card) throw Object.assign(new Error('No such card.'), { status: 404 });
  const body = await readBody(req);
  const worthBefore = card.value;

  // The text first. This goes through the same re-cut the author's own form
  // uses, so it is cleaned and checked the same way, the craft is scored
  // again, and the seed stays where it is — the house can rewrite a card but
  // cannot roll it a better rarity by rewriting it, any more than its author
  // can. `naming` is the one thing the author's route does not get.
  const text = {};
  for (const key of CARD_TEXT) if (body[key] != null) text[key] = body[key];
  if (Object.keys(text).length) Cards.editCard(card, text, { naming: true });

  // Then the rarity, which the roll decided and only the house may overrule.
  // Its worth follows the new rarity, unless a price is named below.
  if (body.rarity != null) {
    if (!Cards.RARITIES.includes(body.rarity)) {
      throw Object.assign(new Error('That is not a rarity.'), { status: 400 });
    }
    if (body.rarity !== card.rarity) {
      card.rarity = body.rarity;
      card.value = Cards.valueFor(card.craft, card.rarity, card.seed);
    }
  }

  // And last a price set by hand, which overrules everything above it.
  if (body.value != null) {
    const v = Number(body.value);
    if (!Number.isFinite(v) || v < 1) throw Object.assign(new Error('A value is a number of at least 1.'), { status: 400 });
    card.value = Math.round(v);
  }

  if (body.ownerId != null) {
    const to = Accounts.byId(String(body.ownerId)) || Accounts.findByUsername(String(body.ownerId));
    if (!to) throw Object.assign(new Error('No such account.'), { status: 404 });
    if (to.id !== card.ownerId) {
      Trading.unpool(card);
      (card.history ||= []).push({ at: Date.now(), event: 'moved', from: card.ownerId, to: to.id });
      card.ownerId = to.id;
      Sections.unfile(card);
    }
  }

  // A card on the table is an offer of a particular worth, and the post
  // settles against that number while both parties are asleep. Change it and
  // the offer is no longer the one anybody made, so it comes off the table
  // rather than trading at a price nobody agreed to.
  const unpooled = card.pooled && card.value !== worthBefore;
  if (unpooled) Trading.unpool(card);

  touch();
  const owner = Accounts.byId(card.ownerId);
  send(res, 200, {
    card: { ...Cards.publicCard(card, card.ownerId), ownerId: card.ownerId },
    owner: owner ? { id: owner.id, username: owner.username, displayName: owner.displayName } : null,
    unpooled,
  });
}

function adminDeleteCard(req, res, id) {
  requireAdmin(req);
  const card = Cards.byId(id);
  if (!card) throw Object.assign(new Error('No such card.'), { status: 404 });
  Cards.deleteCard(card);
  send(res, 200, { ok: true });
}

// --- the page itself -------------------------------------------------------

function servePage(req, res) {
  const user = currentUser(req);
  const html = user ? views.app : views.door;
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    // The door is worth having in an index; a collection is not.
    'X-Robots-Tag': user ? 'noindex, nofollow' : 'index, follow',
  });
  res.end(html);
}

// --- the switchboard -------------------------------------------------------

/**
 * Handle a /flashcards request. Returns true if it took the request, so the
 * room server knows to stop looking for a file to serve.
 */
export function handle(req, res, url) {
  const pathname = url.pathname;
  const isApi = pathname === '/api/flashcards' || pathname.startsWith('/api/flashcards/');
  const isPage = pathname === '/flashcards' || pathname.startsWith('/flashcards/');
  if (!isApi && !isPage) return false;

  // The room is shut. Everything under /flashcards says so and nothing below
  // this line runs, which is what keeps a closed room from writing anything.
  // The request is still taken, so it cannot fall through to the game page.
  if (outage) {
    if (isApi) {
      send(res, 503, { error: 'The flashcards room is closed for a moment. Nothing has been lost.' });
    } else {
      res.writeHead(503, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': '120',
        'X-Robots-Tag': 'noindex, nofollow',
      });
      res.end(views.closed);
    }
    return true;
  }

  const done = (promise) => {
    Promise.resolve(promise).catch((err) => {
      if (!res.headersSent) fail(res, err);
    });
  };

  if (isPage) {
    // One page, one address. Anything deeper is somebody guessing.
    if (pathname !== '/flashcards' && pathname !== '/flashcards/') {
      res.writeHead(302, { Location: '/flashcards', 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, { error: 'Method not allowed.' });
      return true;
    }
    servePage(req, res);
    return true;
  }

  if (req.method !== 'GET' && !originOk(req)) {
    send(res, 403, { error: 'That request came from somewhere else.' });
    return true;
  }

  const route = pathname.replace(/^\/api\/flashcards\/?/, '');
  // Percent-encoding off the wire can be malformed, and decoding it then
  // throws. This runs before the promise below catches anything, so an
  // unguarded decode here is an exception with nothing underneath it to land
  // on — which takes the whole process, card game and all.
  let head, a, b;
  try {
    [head, a, b] = route.split('/').map((s) => decodeURIComponent(s || ''));
  } catch {
    send(res, 400, { error: 'That address will not decode.' });
    return true;
  }
  const method = req.method;

  done(
    (async () => {
      // --- the door
      //
      // The same four handlers the front hall uses, answering with a shelf of
      // cards rather than a menu. Kept at this address as well as at
      // /api/site because the flashcards room has its own door page, and a
      // bookmarked sign-in form should not stop working because the site grew
      // a front hall.
      if (head === 'register' && method === 'POST') return Door.register(req, res, snapshot);
      if (head === 'login' && method === 'POST') return Door.login(req, res, snapshot);
      if (head === 'logout' && method === 'POST') return Door.logout(req, res);
      if (head === 'account' && method === 'POST') return Door.account(req, res, snapshot);
      if (head === 'account' && method === 'DELETE') return deleteOwnAccount(req, res);
      if (head === 'me' && method === 'GET') return send(res, 200, snapshot(requireUser(req)));

      // --- cards
      if (head === 'appraise' && method === 'POST') return handleAppraise(req, res);
      if (head === 'cards' && !a && method === 'POST') return handleCreateCard(req, res);
      if (head === 'cards' && a && method === 'POST') return handleEditCard(req, res, a);
      if (head === 'cards' && a && method === 'DELETE') return handleDeleteCard(req, res, a);

      // --- a member's own decks and sub-decks
      if (head === 'export' && method === 'GET') return handleExport(req, res, url);
      if (head === 'import' && method === 'POST') return handleImport(req, res);
      if (head === 'decks' && !a && method === 'POST') return handleCreateDeck(req, res);
      if (head === 'decks' && a && method === 'POST') return handleRenameDeck(req, res, a);
      if (head === 'decks' && a && method === 'DELETE') return handleDeleteDeck(req, res, a);

      // --- the trading post
      if (head === 'trade' && a === 'offer' && method === 'POST') return handleOffer(req, res);
      if (head === 'trade' && a === 'withdraw' && method === 'POST') return handleWithdraw(req, res);

      // --- the panel
      if (head === 'admin') {
        if (a === 'overview' && method === 'GET') return adminOverview(req, res);
        if (a === 'users' && b && method === 'GET') return adminUser(req, res, b);
        if (a === 'users' && b && method === 'POST') return adminPatchUser(req, res, b);
        if (a === 'users' && b && method === 'DELETE') return adminDeleteUser(req, res, b);
        if (a === 'mythic' && method === 'POST') return adminMythic(req, res);
        if (a === 'cards' && b && method === 'POST') return adminPatchCard(req, res, b);
        if (a === 'cards' && b && method === 'DELETE') return adminDeleteCard(req, res, b);
      }

      send(res, 404, { error: 'No such thing.' });
    })()
  );
  return true;
}

// --- housekeeping ----------------------------------------------------------

export async function start() {
  // Production on an ephemeral disk is the quietest way to lose everything:
  // the site comes up, the room works, and every account disappears at the
  // next spin-down with nothing in the log to say so. Better to shut the room
  // and be obvious about why. THIEVERY_ALLOW_EPHEMERAL=1 is the way out for
  // anyone who genuinely means it.
  if (process.env.NODE_ENV === 'production' && !R2.configured && process.env.THIEVERY_ALLOW_EPHEMERAL !== '1') {
    outage = { reason: 'no durable storage is configured' };
    const absent = R2.missing();
    const here = R2.present();
    console.error(
      'flashcards: NO DURABLE STORAGE. The room is closed.\n' +
        `  Missing: ${absent.join(', ')}\n` +
        `  Already set: ${here.length ? here.join(', ') : 'none of the four'}\n` +
        '  This is production, so the only place left to keep accounts would be a\n' +
        '  disk that is wiped on the next deploy or spin-down. Set the missing\n' +
        '  variables above — or set THIEVERY_ALLOW_EPHEMERAL=1 if losing\n' +
        '  everything really is fine.\n' +
        '  The card game is unaffected and is running normally.'
    );
    return;
  }

  // Awaited before anything else: nothing below may touch the store until the
  // document has been read in.
  try {
    const { fresh, where } = await Store.open();
    console.log(`flashcards: ${fresh ? 'starting a new document at' : 'loaded'} ${where}`);
  } catch (err) {
    // Unreachable bucket, wrong key, expired token. The data is almost
    // certainly fine and merely out of reach, so the room shuts and writes
    // nothing rather than starting empty and saving that over the top.
    outage = { reason: 'the ledger could not be read' };
    console.error(
      `flashcards: THE ROOM IS CLOSED. ${err.message}\n` +
        `  ${R2.hintFor(err.cause || err)}\n` +
        '  Nothing will be written while it is closed, so the stored data is safe.\n' +
        '  The card game is unaffected and is running normally.'
    );
    return;
  }

  const swept = Cards.sweepWelcome();
  if (swept) console.log(`flashcards: took back ${swept} of the old welcome cards`);

  await Accounts.ensureAdmin();
  // Sessions nobody has used for a month are swept once an hour, on the same
  // rhythm the room server forgets an empty table.
  setInterval(() => Accounts.sweepSessions(), 60 * 60_000).unref?.();
}
