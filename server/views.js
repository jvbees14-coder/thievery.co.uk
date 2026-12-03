// ---------------------------------------------------------------------------
// The pages, as they leave the building.
//
// Every page behind a room is a file in server/views/, and every one of them
// used to carry its own copy of the bar along the top. They drifted: each room
// linked to a different handful of the others, and each had its own wordmark.
// So the shared pieces are written once, here, and a view asks for them by
// name:
//
//   {{head:flashcards,menu}}  the shared <head>: icons, the one webfont, the
//                             tokens, the base stylesheets, then the room's
//                             own sheets named after the colon, then prefs.js
//   {{bar:flashcards}}        the bar, with that room marked as the one you
//                             are in. On a phone its links become the tab bar
//                             along the bottom of the screen.
//   {{bar:public}}            the bar without an account menu, for pages
//                             anybody sees; {{bar:public:cards}} marks a room
//   {{foot}}                  the links along the bottom of every page
//   {{contact}}               the contact address as a mailto link
//   {{icon:cards}}            one of the room icons, inline
//
// Two other things are done on the way out. The comments are taken out: the
// views are annotated for whoever maintains them, and none of that is for the
// visitor, who can read every word of it with "view source". And every local
// stylesheet, script and image the page names is given a ?v= of its own
// contents, so the static block in index.js can tell a browser to keep it for
// a year: a file that changes gets a new address, and nobody is left holding
// last month's stylesheet.
//
// Nothing here reads the store, so the pages it builds are the same whether
// or not the ledger is within reach.
// ---------------------------------------------------------------------------

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const VIEWS = path.join(__dirname, 'views');
const PUBLIC = path.join(__dirname, '..', 'public');

// --- the icons --------------------------------------------------------------

// One set, drawn on a 24-unit grid with a round 1.75 stroke, so every icon on
// the site has the same weight. They are inline so they take the colour of
// whatever they sit in and cost no request.
export const ICONS = {
  cards: '<rect x="3.5" y="5" width="9.5" height="14" rx="1.5" transform="rotate(-10 8.25 12)"/><rect x="11" y="4.5" width="9.5" height="14" rx="1.5" transform="rotate(8 15.75 11.5)"/><path d="M15.7 9.4l1.8 2.2-1.8 2.2-1.8-2.2z"/>',
  flashcards: '<rect x="3" y="7" width="15" height="11" rx="1.5"/><path d="M6 4.5h13.5A1.5 1.5 0 0 1 21 6v9"/><path d="M6 11h9M6 14h6"/>',
  battle: '<path d="M4.5 4.5l9 9M4.5 4.5h3.5M4.5 4.5V8"/><path d="M19.5 4.5l-9 9M19.5 4.5H16M19.5 4.5V8"/><path d="M8 16l-3 3M16 16l3 3M6.5 14.5l3 3M17.5 14.5l-3 3"/>',
  switchhead: '<path d="M4.5 8.5h14l-3-3M19.5 15.5h-14l3 3"/>',
  mindmaps: '<circle cx="12" cy="12" r="3"/><circle cx="4.5" cy="6" r="2"/><circle cx="19.5" cy="6.5" r="2"/><circle cx="18" cy="18.5" r="2"/><path d="M9.5 10.5L6 7.2M14.7 10.8l3.2-2.8M14.1 14.4l2.6 2.8"/>',
  stats: '<path d="M4.5 19.5h15M7 19.5V12M12 19.5V6.5M17 19.5V10"/>',
  account: '<circle cx="12" cy="9" r="3.75"/><path d="M5.5 19.5c1.1-3.75 3.75-5.25 6.5-5.25s5.4 1.5 6.5 5.25"/>',
  members: '<circle cx="9" cy="9" r="3"/><circle cx="16.5" cy="10" r="2.25"/><path d="M3 19c.75-3 3-4.5 6-4.5s5.25 1.5 6 4.5M15 14.25c2.25 0 4.5 1.1 5.25 3.75"/>',
  tools: '<path d="M14.5 5.5a4 4 0 0 0-5 5L4 16l4 4 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z"/>',
  explainers: '<circle cx="12" cy="12" r="2.5"/><ellipse cx="12" cy="12" rx="9.5" ry="4.25" transform="rotate(-28 12 12)"/><circle cx="19.6" cy="7.2" r="1.1"/>',
  gerrymander: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h6v4h10M10 4v6M14 14v6"/>',
  lockup: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3M12 14.5v2"/>',
  universe: '<circle cx="12" cy="12" r="2.5"/><path d="M19.6 9.2A8 8 0 1 1 15.6 4.9"/><circle cx="18.2" cy="6.2" r="1.6"/><path d="M3 20.5l3.5-3.5"/>',
  ripple: '<circle cx="12" cy="12" r="1.5"/><path d="M8 8.5a5 5 0 0 0 0 7M16 8.5a5 5 0 0 1 0 7M5 5.5a9 9 0 0 0 0 13M19 5.5a9 9 0 0 1 0 13"/>',
  optics: '<path d="M3 15l7-5 4 6.5 7-9"/><path d="M12 4l5.5 9.5h-11z" transform="rotate(8 12 9)"/>',
  sand: '<path d="M7 3.5h10M7 20.5h10M8 3.5c0 4 4 5 4 8.5s-4 4.5-4 8.5M16 3.5c0 4-4 5-4 8.5s4 4.5 4 8.5"/><path d="M9.5 18.5h5"/>',
  drift: '<path d="M3 16l4-6 3 4 3-7 4 6 4-2"/><path d="M3 20h18"/>',
  circuit: '<path d="M4 12h3l1.5-3 2 6 2-6 2 6 1.5-3H20"/><circle cx="4" cy="12" r="1"/><circle cx="20" cy="12" r="1"/>',
  life: '<rect x="4" y="4" width="4.5" height="4.5" rx="1"/><rect x="9.75" y="9.75" width="4.5" height="4.5" rx="1"/><rect x="15.5" y="9.75" width="4.5" height="4.5" rx="1"/><rect x="4" y="15.5" width="4.5" height="4.5" rx="1"/><rect x="9.75" y="15.5" width="4.5" height="4.5" rx="1"/>',
  more: '<circle cx="5.5" cy="12" r="1.25"/><circle cx="12" cy="12" r="1.25"/><circle cx="18.5" cy="12" r="1.25"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  share: '<path d="M12 15V4M8 8l4-4 4 4"/><path d="M5 12v6.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V12"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M8 14h8"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.6v.3M12 17h.01"/>',
};

export function icon(name, cls = 'icon') {
  const body = ICONS[name];
  if (!body) return '';
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;
}

// --- the rooms --------------------------------------------------------------

// The rooms the bar links to, in the order it lists them. The long name is
// for a wide screen and the short one for a tab, which has room for one word
// under its icon.
//
// A phone's tab bar holds five things and five words is already a squeeze,
// so once there was a sixth place to go the fifth tab became "More": the
// first four rooms keep a tab each, and everything in MORE is a row in the
// sheet that tab opens. Mind maps is a room on a wide bar and a row on a
// phone; Lockup, Gerrymander and the tools are rows that were never tabs.
const ROOMS = [
  { id: 'cards', href: '/cards', name: 'Play Thievery', short: 'Play' },
  { id: 'flashcards', href: '/flashcards', name: 'Flashcards', short: 'Flashcards' },
  { id: 'battle', href: '/battle', name: 'Battle', short: 'Battle' },
  { id: 'switchhead', href: '/switchhead', name: 'Switchhead', short: 'Switchhead' },
  { id: 'mindmaps', href: '/mindmaps', name: 'Mind maps', short: 'Maps' },
];

// The science toys: six more static games made in their own projects (each a
// folder of Cool beside Pocket Universe) and served the way Pocket Universe is
// (index.js): a folder of public/, its page given the bar and our tokens on
// the way out. `main` is the id of the play area, where the skip link lands.
// Their CSS variables and storage keys carry each folder's own prefix. They
// are rows under More, tiles in the hall and cards on the front page, but
// never links in the bar, which has no room left.
export const TOYS = [
  { slug: 'ripple-tank', id: 'ripple', name: 'Ripple Tank', main: 'play', note: 'Make waves and watch them interfere', description: 'A wave tank. Drop sources, draw walls and slits, and watch interference, diffraction and the Doppler effect.' },
  { slug: 'pinball-optics', id: 'optics', name: 'Pinball Optics', main: 'play', note: 'Bend a laser onto its targets', description: 'A light puzzle. Place mirrors, lenses and prisms to bend a laser onto its targets, with real refraction.' },
  { slug: 'falling-sand', id: 'sand', name: 'Falling Sand', main: 'play', note: 'Pour elements and watch them react', description: 'A pixel world of sand, water, lava, salt, acid and more, which fall, flow, burn and react.' },
  { slug: 'continental-drift', id: 'drift', name: 'Continental Drift', main: 'play', note: 'Push plates and raise mountains', description: 'A plate tectonics sandbox. Push plates together and apart, raise mountains, open oceans, and replay Earth since Pangaea.' },
  { slug: 'circuit-garden', id: 'circuit', name: 'Circuit Garden', main: 'play', note: 'Wire the lights to the right brightness', description: 'A circuit puzzle. Wire batteries, resistors and LEDs until every light glows just right, with real electronics underneath.' },
  { slug: 'cellular-garden', id: 'life', name: 'Cellular Garden', main: 'play', note: 'Simple rules, surprising life', description: "Conway's Game of Life and its relatives, with a pattern library and challenges." },
];

const MORE = [
  { id: 'mindmaps', href: '/mindmaps', name: 'Mind maps', note: 'One idea in the middle, and everything branching off it' },
  { id: 'lockup', href: '/lockup', name: 'Lockup', note: 'Keep the thieves out of the vault' },
  { id: 'gerrymander', href: '/gerrymander/', name: 'Gerrymander', note: 'Draw the map, win the seats' },
  { id: 'universe', href: '/pocket-universe/', name: 'Pocket Universe', note: 'Throw planets about and watch gravity do the rest' },
  ...TOYS.map((t) => ({ id: t.id, href: `/${t.slug}/`, name: t.name, note: t.note })),
  { id: 'tools', href: '/tools', name: 'Tools', note: 'Small things that each do one job' },
  { id: 'explainers', href: '/how-it-works', name: 'How it works', note: 'Learn how things work by playing with them' },
];

export function bar(current = '', { signedIn = true, main = 'main' } = {}) {
  const LENS = '<span class="menu-nav-lens" aria-hidden="true"></span>';
  const moreHere = MORE.some((m) => m.id === current);
  const links = ROOMS.map((r) => {
    const here = r.id === current ? ' aria-current="page"' : '';
    // A room that is a row under More on a phone has no tab there, so it
    // carries no lens either: the lens belongs to the More tab instead.
    const tab = !MORE.some((m) => m.id === r.id);
    const label =
      r.name === r.short
        ? `<span>${r.name}</span>`
        : `<span class="when-wide">${r.name}</span><span class="when-narrow">${r.short}</span>`;
    // On a phone the face is what the current tab's lens hugs, so the lens is
    // as wide as the word under it rather than a fifth of the bar. The lens
    // is an element of its own so it can glide to the next tab without
    // stretching the icon and the word along with it.
    const lens = here && tab ? LENS : '';
    return `<a class="menu-nav-link${tab ? '' : ' menu-nav-wide'}" id="nav-${r.id}" href="${r.href}"${here}><span class="menu-nav-face">${lens}${icon(r.id)}${label}</span></a>`;
  }).concat(
    // The phone's fifth tab. It is a link to the sheet so that it still does
    // something with scripts off (the sheet is on the page), and shell.js
    // opens the sheet properly when they are on.
    `<a class="menu-nav-link menu-nav-more" id="nav-more" href="#more-sheet" role="button" aria-haspopup="dialog" aria-controls="more-sheet"${moreHere ? ' aria-current="page"' : ''}><span class="menu-nav-face">${moreHere ? LENS : ''}${icon('more')}<span>More</span></span></a>`
  ).join('\n      ');
  const sheet = `<dialog class="sheet more-sheet" id="more-sheet" aria-labelledby="more-title">
    <div class="sheet-head"><h2 id="more-title">More</h2><button class="sheet-close" type="button" data-close-sheet aria-label="Close">${icon('close')}</button></div>
    <nav class="more-list" aria-label="More">
      ${MORE.map((m) => `<a href="${m.href}"${m.id === current ? ' aria-current="page"' : ''}>${icon(m.id)}<span><b>${m.name}</b><small>${m.note}</small></span></a>`).join('\n      ')}
    </nav>
  </dialog>`;
  const skip = `<a class="skip-link" href="#${main}">Skip to content</a>`;
  const mark = '<a class="site-mark wordmark" href="/">Thievery<em>.co.uk</em></a>';
  // Gerrymander is not a room (it is a static game with no account), so it is
  // not one of the five tabs. It is a sixth link outside the nav, shown only
  // where the bar has room for it, which leaves the phone's tab bar alone.
  // Lockup is the same kind of thing (one page, no account) and gets the same
  // kind of link, but it is in the bar whenever the bar is along the top:
  // Gerrymander's waits until there is room for both.
  const extraHere = current === 'gerrymander' ? ' aria-current="page"' : '';
  const lockupHere = current === 'lockup' ? ' aria-current="page"' : '';
  // How it works is a third extra link, with its name, once the bar has room
  // for it (see shell.css); on a phone it is a row under More.
  const hiwHere = current === 'explainers' ? ' aria-current="page"' : '';
  // Pocket Universe is a fourth, the same kind of thing as Gerrymander (a
  // static game built elsewhere, no account), and the last to find room: it
  // joins the others only on the widest bars (see shell.css). Everywhere else
  // it is a row under More, a tile in the hall and a card on the front page.
  const puHere = current === 'universe' ? ' aria-current="page"' : '';
  // The nav and the extra link are held together so a wide bar can centre
  // them as one row, on the page rather than in whatever room the account
  // button leaves. On a phone the holder steps aside (display: contents) and
  // the nav becomes the tab bar as before.
  const nav = `<div class="site-links">
    <nav class="menu-nav" aria-label="Rooms">
      ${links}
    </nav>
    <a class="menu-nav-link site-extra site-extra-early" href="/lockup"${lockupHere}>${icon('lockup')}<span>Lockup</span></a>
    <a class="menu-nav-link site-extra" href="/gerrymander/"${extraHere}>${icon('gerrymander')}<span>Gerrymander</span></a>
    <a class="menu-nav-link site-extra site-extra-compact" href="/how-it-works"${hiwHere}>${icon('explainers')}<span>How it works</span></a>
    <a class="menu-nav-link site-extra site-extra-late" href="/pocket-universe/"${puHere}>${icon('universe')}<span>Pocket Universe</span></a>
    </div>`;
  if (!signedIn) {
    return `${skip}
  <header class="site-bar">
    ${mark}
    ${nav}
  </header>
  ${sheet}`;
  }
  return `${skip}
  <header class="site-bar">
    ${mark}
    ${nav}
    <div class="site-who">
      <button id="who" class="site-who-btn" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="who-menu" aria-label="Account"></button>
      <div id="who-menu" class="site-menu" role="menu" hidden>
        <a href="/#account" role="menuitem">Account settings</a>
        <a href="/#stats" role="menuitem">Stats</a>
        <a href="/#members" id="who-members" role="menuitem" hidden>Members</a>
        <hr />
        <button data-motion-toggle type="button" role="menuitemcheckbox">Banner animations <span class="motion-state"></span></button>
        <button data-act="signout" type="button" role="menuitem">Sign out</button>
      </div>
    </div>
  </header>
  ${sheet}`;
}

// The last line changes on every page load, from a short list. It is the one
// joke on a page that is otherwise all business, and it sits where it cannot
// get in the way of anything.
const ASIDES = [
  'No cards were harmed. Several were stolen.',
  'Everything here is free. Taking it is the whole point.',
  'Please return all hands to their owners by the end of the round.',
  'Made in Britain, pocketed everywhere.',
  'Cards, flashcards and nothing else of value.',
];

export function foot() {
  const aside = ASIDES[Math.floor(Math.random() * ASIDES.length)];
  return `<footer class="site-foot">
    <p class="site-foot-line">Free card games, flashcards and small tools. No adverts, no charges.</p>
    <nav aria-label="About this site">
      <a href="/about">About</a>
      <a href="/privacy">Privacy</a>
      <a href="/tools">Tools</a>
      <a href="/how-it-works">How it works</a>
      <a href="/about#credits">Credits</a>
      <a href="https://github.com/jvbees14-coder/thievery.co.uk" rel="noopener">GitHub</a>
    </nav>
    <p class="site-foot-aside">${aside}</p>
    <p class="site-foot-small">&copy; ${new Date().getFullYear()} Thievery.co.uk</p>
  </footer>`;
}

// --- the head ------------------------------------------------------------------

// The next page, fetched while the pointer is still on its way there. Only
// fetched, never prerendered: a prerender runs the page's scripts, and the
// rooms' scripts open the socket and sit people down, which nobody should do
// by hovering. Moderate eagerness waits for a hover or a press, so a page of
// links is not a burst of requests. Our own pages only, never the API, and
// never a link marked data-no-prefetch. A browser without the feature reads
// a script type it does not know and ignores it.
const SPECULATION = `<script type="speculationrules">${JSON.stringify({
  prefetch: [{
    where: { and: [
      { href_matches: '/*' },
      { not: { href_matches: '/api/*' } },
      { not: { selector_matches: '[data-no-prefetch]' } },
    ] },
    eagerness: 'moderate',
  }],
})}</script>`;

// Everything a page needs before its first paint, in the order it needs it.
// The tokens come before every other sheet because every other sheet is
// written in them; the room's own sheets come after the base, so a room can
// override it; prefs.js comes last, without defer, so its attributes are on
// <html> before anything is drawn.
export function head(rooms = []) {
  const sheets = ['fonts', 'tokens', 'style', 'shell', 'controls', ...rooms];
  return [
    '<meta name="color-scheme" content="dark light" />',
    '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0a0c14" />',
    '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f5efe2" />',
    '<link rel="icon" href="/icons/icon.svg" type="image/svg+xml" />',
    '<link rel="icon" href="/icons/icon-192.png" sizes="192x192" type="image/png" />',
    '<link rel="apple-touch-icon" href="/icons/icon-180.png" />',
    '<link rel="manifest" href="/site.webmanifest" />',
    '<link rel="preload" href="/fonts/limelight-400-latin.woff2" as="font" type="font/woff2" crossorigin />',
    ...sheets.map((s) => `<link rel="stylesheet" href="/${s}.css" />`),
    '<script src="/prefs.js"></script>',
    '<script src="/shell.js" defer></script>',
    '<script src="/controls.js" defer></script>',
    SPECULATION,
  ].join('\n  ');
}

// --- the address of an asset --------------------------------------------------

// Each file's version is a hash of what is in it, remembered against its
// modification time so a busy page is not re-reading every stylesheet on every
// request, and so a file edited while the server runs still gets a new address.
const versions = new Map();

function versionOf(rel) {
  const abs = path.join(PUBLIC, rel);
  if (!abs.startsWith(PUBLIC)) return null;
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    return null;
  }
  const known = versions.get(abs);
  if (known && known.mtime === stat.mtimeMs) return known.v;
  const v = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex').slice(0, 10);
  versions.set(abs, { mtime: stat.mtimeMs, v });
  return v;
}

const ASSET_RE = /(href|src)="\/([\w./-]+\.(?:css|js|png|svg|woff2|webmanifest))"/g;

export function versioned(html) {
  return html.replace(ASSET_RE, (whole, attr, rel) => {
    const v = versionOf(rel);
    return v ? `${attr}="/${rel}?v=${v}"` : whole;
  });
}

// --- putting a page together ------------------------------------------------------

// Where people are told to write to: the site's own address, unless the
// environment names another.
const CONTACT_EMAIL = 'admin@thievery.co.uk';
function contact() {
  const email = String(process.env.THIEVERY_CONTACT_EMAIL || CONTACT_EMAIL).trim();
  const safe = email.replace(/[<>"&]/g, '');
  return `<a href="mailto:${safe}">${safe}</a>`;
}

/** Comments out, so the page says only what it means to the visitor. */
export function strip(html) {
  return html.replace(/<!--[^]*?-->/g, '').replace(/(?:[ ]*[\r]?[\n]){3,}/g, '\n\n');
}

/** A view with its shared pieces put in and its comments taken out. */
export function render(html) {
  let out = html.split('{{foot}}').join(foot()).split('{{contact}}').join(contact());
  out = out.replace(/\{\{head(?::([\w,-]*))?\}\}/g, (_, list) => head(list ? list.split(',').filter(Boolean) : []));
  out = out.replace(/\{\{icon:(\w+)\}\}/g, (_, name) => icon(name));
  out = out.replace(/\{\{bar:public(?::(\w+))?\}\}/g, (_, current) => bar(current || '', { signedIn: false }));
  for (const current of ['', ...ROOMS.map((r) => r.id), 'home']) {
    out = out.split(`{{bar:${current || 'none'}}}`).join(bar(current));
  }
  return versioned(strip(out));
}

/**
 * A page that was not written here, with the site's bar put across the top.
 *
 * Gerrymander is built in another project and copied into public/ whole, so
 * it carries no placeholders and has its own stylesheet, written in a copy of
 * our tokens. It gets the bar on the way out instead: shell.css, which dresses
 * the bar without the rest of the site's sheets, and shell.js for its scroll
 * edge and the phone's tab bar. Not style.css, whose page-wide rules would
 * fight the game's, and not prefs.js, which would write over the game's own
 * data-motion on <html>. `main` is the id the skip link should land on.
 */
// A page built elsewhere can also be given the head tags it was built
// without (`head`: the canonical address, the share tags) and the site's name
// in its title (`title`), so it is found and shared as one of ours. Its own
// files are left exactly as the build wrote them.
//
// `tokens` is for a page that does not carry its own copy of our tokens, as
// Gerrymander does: it brings fonts.css and tokens.css in ahead of shell.css,
// which is written in them. Pocket Universe asks for it. Its own variables
// are all `--pu-` so that ours, which arrive after its styles, change none of
// its colours.
export function withBar(html, current, { main = 'main', head = '', title = '', tokens = false } = {}) {
  const base = tokens ? '\n    <link rel="stylesheet" href="/fonts.css" />\n    <link rel="stylesheet" href="/tokens.css" />' : '';
  const sheet = `${head}${base}\n    <link rel="stylesheet" href="/shell.css" />\n    <script src="/shell.js" defer></script>\n  </head>`;
  const top = bar(current, { signedIn: false, main });
  let out = html.replace('</head>', sheet).replace(/<body([^>]*)>/, (open) => `${open}\n  ${top}`);
  if (title) out = out.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`);
  return versioned(out);
}

export function readView(name) {
  return render(fs.readFileSync(path.join(VIEWS, name), 'utf8'));
}
