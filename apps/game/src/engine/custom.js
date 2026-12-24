// The cast in force: names, colours, liveries, per-character kart defaults,
// driving stats and power cooldowns, the campaign posters and the game's own
// settings (the title's announcement, the reward multipliers), as the admin
// set them on the game server.
//
// The roster comes from the game server (GET /api/roster) and is the same for
// every player. The static build (GitHub Pages) has no server and plays the
// default cast. Nothing is kept in this browser any more: the old per-browser
// edits under localStorage['kr-custom'] are deleted once at load, so they can
// never resurface (A-018).
//
// Two copies, on purpose:
//   - the roster in force, which applyCustom lays over the shared CHARACTERS
//     in place (so the rest of the game needs no knowledge of this module) and
//     which the circuits read their posters from;
//   - the Workshop's draft, which the admin form mutates. It only reaches the
//     game once the server has accepted it and sent it back (setRoster), so a
//     rejected or abandoned edit never shows in a race.
import { BASE, CHARACTERS } from './data.js';
import { cleanStyle } from './kartstyle.js';
import { G } from './state.js';

const LEGACY_KEY = 'kr-custom';
const ADS_MAX = 8;
const COLOUR = /^#[0-9a-f]{6}$/i;
/** The driving figures the admin may override, and the ranges the server enforces (roster.js). */
export const STAT_KEYS = ['speed', 'accel', 'handling', 'weight'];
export const STAT_RANGE = [0.6, 1.6];
export const CD_RANGE = [0.5, 2];
export const MULT_RANGE = [0.5, 5];
export const ANNOUNCE_MAX = 140;

/** A finite number held within `[min, max]`, to two decimals; null for anything that is not a number. */
function ranged(v, [min, max]) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.round(Math.min(max, Math.max(min, v)) * 100) / 100;
}

const empty = () => ({ chars: {}, ads: [] });
const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isImage = v => typeof v === 'string' && v.startsWith('data:image/');

/**
 * Keep only what the game can render from an untrusted roster: known
 * character ids, string texts, `#rrggbb` colours, image data URLs, a cleaned
 * style, and numbers held within their ranges (stats, cooldown, multipliers).
 * The server validates strictly; this only makes sure a malformed answer
 * degrades to the default cast instead of breaking a race. `game` is left out
 * when nothing in it is set, as the server does.
 */
export function normaliseRoster(input) {
  const out = empty();
  if (!isPlain(input)) return out;
  const chars = isPlain(input.chars) ? input.chars : {};
  for (const c of CHARACTERS) {
    const o = Object.hasOwn(chars, c.id) && isPlain(chars[c.id]) ? chars[c.id] : null;
    if (!o) continue;
    const e = {};
    for (const k of ['name', 'title', 'quote']) if (typeof o[k] === 'string' && o[k].trim()) e[k] = o[k];
    for (const k of ['suit', 'kart']) if (typeof o[k] === 'string' && COLOUR.test(o[k])) e[k] = o[k].toLowerCase();
    if (isImage(o.livery)) e.livery = o.livery;
    const style = cleanStyle(o.style);
    if (Object.keys(style).length) e.style = style;
    if (isPlain(o.stats)) {
      const stats = {};
      for (const k of STAT_KEYS) { const n = ranged(o.stats[k], STAT_RANGE); if (n !== null) stats[k] = n; }
      if (Object.keys(stats).length) e.stats = stats;
    }
    const cd = ranged(o.cdMult, CD_RANGE);
    if (cd !== null && cd !== 1) e.cdMult = cd;
    if (Object.keys(e).length) out.chars[c.id] = e;
  }
  if (Array.isArray(input.ads)) out.ads = input.ads.filter(isImage).slice(0, ADS_MAX);
  if (isPlain(input.game)) {
    const g = {};
    // control characters and angle brackets never reach the screen, whatever the source (the server strips them too)
    const announce = typeof input.game.announce === 'string' ? input.game.announce.replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').trim().slice(0, ANNOUNCE_MAX) : '';
    if (announce) g.announce = announce;
    for (const k of ['xpMult', 'coinMult']) { const n = ranged(input.game[k], MULT_RANGE); if (n !== null && n !== 1) g[k] = n; }
    if (Object.keys(g).length) out.game = g;
  }
  return out;
}

/** The game settings of the roster in force, every field present: `{ announce, xpMult, coinMult }`. */
export function gameSettings(roster = CUSTOM) {
  const g = roster.game || {};
  return { announce: g.announce || '', xpMult: g.xpMult ?? 1, coinMult: g.coinMult ?? 1 };
}

/** `1.5` as the title writes a multiplier: « ×1,5 ». */
const times = n => '×' + String(n).replace('.', ',');

/**
 * The line the title screen shows every player: the admin's announcement,
 * then the multipliers in force when one is not 1 (« XP ×2 · Politicoins
 * ×1,5 »). Empty when there is nothing to say.
 */
export function announcement(game = gameSettings()) {
  const boosts = [];
  if (game.xpMult !== 1) boosts.push('XP ' + times(game.xpMult));
  if (game.coinMult !== 1) boosts.push('Politicoins ' + times(game.coinMult));
  return [game.announce, boosts.join(' · ')].filter(Boolean).join(' — ');
}

const clone = roster => normaliseRoster(JSON.parse(JSON.stringify(roster)));

/** The roster in force. Treat as read-only; setRoster replaces it. */
let CUSTOM = empty();
/** The Workshop's working copy, which the admin form edits in place. */
let DRAFT = empty();

/** The roster in force: what every race and screen shows. */
export const getCustom = () => CUSTOM;

/** The Workshop's draft. Mutating it is how the admin form edits. */
export const getDraft = () => DRAFT;

/** Start editing from the roster in force, dropping any abandoned draft. */
export function beginDraft() { DRAFT = clone(CUSTOM); return DRAFT; }

/**
 * Replace the draft with an imported roster (a file the admin exported
 * earlier), cleaned like any untrusted roster. Nothing reaches the game
 * before it is saved.
 */
export function importDraft(roster) { DRAFT = normaliseRoster(roster); return DRAFT; }

/** Empty the draft: the form shows the default cast until it is saved. */
export function clearDraft() { DRAFT = empty(); return DRAFT; }

/** Put a roster in force (the server's answer) and apply it to the cast. */
export function setRoster(roster) {
  CUSTOM = normaliseRoster(roster);
  applyCustom();
}

/**
 * At load: the default cast, until the server's roster arrives. Deletes the
 * old per-browser edits, which are no longer read.
 */
export function loadCustom() {
  try { localStorage.removeItem(LEGACY_KEY); } catch (e) { /* storage unavailable: nothing to forget */ }
  CUSTOM = empty();
  DRAFT = empty();
  applyCustom();
}

/** Lay the roster in force over the shared CHARACTERS, falling back to BASE. */
export function applyCustom() {
  CHARACTERS.forEach((c, i) => {
    const b = BASE[i], o = CUSTOM.chars[c.id] || {};
    c.name = (o.name || '').trim() || b.name;
    c.title = (o.title || '').trim() || b.title;
    c.quote = (o.quote || '').trim() || b.quote;
    c.look.suit = o.suit ? parseInt(o.suit.slice(1), 16) : b.suit;
    c.kart = o.kart ? parseInt(o.kart.slice(1), 16) : b.kart;
    c.livery = o.livery || null;
    c.style = o.style || undefined;
    // a new object: a kart reads its character's stats when it is built (race.js), so a race under way keeps its own
    c.stats = { ...b.stats, ...o.stats };
    c.cdMult = o.cdMult ?? 1;
  });
  G.thumbPoly = null;
}

/**
 * The figures the server races with, as it sends them at the start of a team
 * race (`[{ id, stats, cdMult }]`, roster.js tuningOf): laid over CHARACTERS
 * so this client predicts its kart with the server's numbers even if its copy
 * of the roster is older. Unknown ids and values out of range are ignored.
 */
export function applyTuning(tune) {
  if (!Array.isArray(tune)) return;
  for (const t of tune) {
    const c = isPlain(t) && CHARACTERS.find(d => d.id === t.id); if (!c) continue;
    if (isPlain(t.stats)) {
      const stats = { ...c.stats };
      for (const k of STAT_KEYS) { const n = ranged(t.stats[k], STAT_RANGE); if (n !== null && n === t.stats[k]) stats[k] = n; }
      c.stats = stats;
    }
    const cd = ranged(t.cdMult, CD_RANGE);
    if (cd !== null && cd === t.cdMult) c.cdMult = cd;
  }
}
