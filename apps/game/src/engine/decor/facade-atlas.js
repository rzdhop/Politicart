// The façade atlas of a circuit's street walls (owner decision D14, PT-2).
//
// Phones cannot draw a town in triangles, so the town is painted: one
// texture per circuit style, drawn once per session on a canvas, holding a
// street's worth of house fronts side by side. The street wall
// (streetwall.js) cuts it into houses and stacks its rows -- a ground floor,
// pairs of upper floors, an eave -- on a ribbon of quads. The depth is in the
// drawing: every opening has a dark reveal on its top and left, cornices and
// balconies throw a shadow band, the wall darkens at its foot and under the
// eave, shop windows show a lit back wall and a floor line.
//
// Layout. The atlas is ATLAS_M metres of street wide (it tiles: the last
// house meets the first) and holds five rows, each a strip as wide as the
// atlas: two ground floors (GROUND_M high), two pairs of floors (FLOORS_M)
// and one eave (EAVE_M), GUTTER_M apart so a mip level never bleeds a row
// into its neighbour. Every row is cut at the same places: a style is a list
// of houses, each `w` metres wide, and a house's column holds its ground
// floor, its floors and its eave in its own colours. atlasLayout(style)
// gives the houses' u ranges and the rows' v ranges; the texture itself is
// facadeAtlas(style).
//
// The night. A second, smaller texture with the same layout holds what
// glows after dark -- about half the windows, the shop fronts, a fanlight --
// on black: the walls' emissive map, whose strength follows the weather's
// night (climate.js nightMaterial). It is drawn in the same pass as the
// colours, so a lit window is one whose shutters are open.
//
// Headless (the game server, the tests) nothing is drawn: canvasTexture
// returns an empty texture, and the layout is all the geometry needs.

import * as THREE from '../three.js';

import { canvasTexture } from '../primitives.js';
import { getPoly } from '../state.js';

/** Metres of street the atlas holds, and the heights of its rows. */
export const ATLAS_M = 51.2, GROUND_M = 4.6, FLOORS_M = 6.4, EAVE_M = 2.4, GUTTER_M = 0.2;
/** The atlas' height in metres (a 2:1 texture). */
export const ATLAS_H_M = ATLAS_M / 2;
/** Pixels per metre: 1024 x 512 on « légers », 2048 x 1024 on « détaillés ». */
export const atlasScale = () => (getPoly() === 'high' ? 40 : 20);

/** How far below a ground floor's top a shop's window starts (its awning hangs there). */
export const SHOP_TOP = 1.45;
/** The rows, top to bottom, with their top edge in metres from the atlas' top. */
export const ROWS = Object.freeze((() => {
  const rows = {}; let y = GUTTER_M / 2;
  for (const [name, h] of [['ground', GROUND_M], ['ground2', GROUND_M], ['floors', FLOORS_M], ['floors2', FLOORS_M], ['eave', EAVE_M]]) { rows[name] = Object.freeze({ y, h }); y += h + GUTTER_M; }
  return rows;
})());

// ---------- The styles ----------
// A house: its width (m), its wall, shutters and trim, and what its ground floor is (a shop with a name, or a door).
const house = (w, wall, shutter, trim, shop) => Object.freeze({ w, wall, shutter, trim, shop });
/**
 * The styles. The widths of a style's houses add up to ATLAS_M. `roof` is
 * the eave's colour, `plinth` the wall's foot, `kind` how its rows are drawn.
 */
export const STYLES = Object.freeze({
  marseille: Object.freeze({
    kind: 'town', roof: '#b9603a', plinth: '#8d8578', glass: '#2b3d52',
    houses: Object.freeze([
      house(9.6, '#e9c46a', '#2e6f95', '#fff4d6', ['bar', 'BAR DE LA MOTION', '#1d5c8a']),
      house(8, '#e8a598', '#3f7d4e', '#fff0e6', ['shop', 'POISSONS DU 49.3', '#2a7f86']),
      house(11.2, '#f2e2b8', '#7a8f9c', '#ffffff', ['shop', 'SAVONNERIE ON LAVE PLUS BLANC', '#5b7f3a']),
      house(7.2, '#d98f5c', '#2f5d7c', '#ffe9cf', ['door', '', '#6b3f2a']),
      house(8.8, '#f4d58d', '#4a7c59', '#fff6dc', ['bar', 'PASTIS LE REMANIEMENT', '#c9a227']),
      house(6.4, '#e6b8a2', '#32667d', '#fff1e8', ['shop', 'TABAC', '#a8322d']),
    ]),
  }),
  montmartre: Object.freeze({
    kind: 'town', roof: '#6f7682', plinth: '#8a857c', glass: '#283445',
    houses: Object.freeze([
      house(8, '#efe9dc', '#7b5b3a', '#ffffff', ['shop', 'CRÊPERIE DU PERCHOIR', '#8a2b2b']),
      house(10.4, '#e4d9c3', '#4d6b57', '#fbf6ea', ['bar', 'CABARET DE LA DISSOLUTION', '#3a2a4f']),
      house(7.2, '#f3ecd9', '#8a4b3b', '#ffffff', ['door', '', '#3f5a48']),
      house(9.6, '#ddd3c0', '#5a6f86', '#f7f1e3', ['shop', 'GALERIE DES PROMESSES', '#2f4f6f']),
      house(8.8, '#ece3cf', '#6b4f3a', '#ffffff', ['bar', 'CHEZ MARIANNE', '#a8322d']),
      house(7.2, '#e9dfc8', '#44604f', '#fbf5e6', ['shop', 'BOULANGERIE DU 49.3', '#b07a2a']),
    ]),
  }),
  versailles: Object.freeze({
    kind: 'park', roof: '#2f5a2c', plinth: '#cfc4a8', glass: '#1e3a1f',
    houses: Object.freeze([
      house(9.6, '#5c9a4e', '#2a4f26', '#e9dfc4', ['niche', 'statue', '#e9e2d0']),
      house(8, '#56924a', '#2a4f26', '#e9dfc4', ['niche', 'alley', '#bcd6a0']),
      house(11.2, '#62a254', '#2a4f26', '#e9dfc4', ['gate', '', '#d4af37']),
      house(7.2, '#58954c', '#2a4f26', '#e9dfc4', ['niche', 'vase', '#e9e2d0']),
      house(8.8, '#5f9e51', '#2a4f26', '#e9dfc4', ['niche', 'alley', '#c6dca8']),
      house(6.4, '#538e47', '#2a4f26', '#e9dfc4', ['niche', 'statue', '#e9e2d0']),
    ]),
  }),
});

/**
 * The shop strips: a street's worth of ground floors alone, for circuits
 * whose buildings are real blocks (the two Paris circuits): the blocks'
 * ground floor takes the strip as its texture, repeating every ATLAS_M
 * metres, in place of a plain wall with a few dark panes.
 */
export const STRIPS = Object.freeze({
  paris: Object.freeze({
    kind: 'town', roof: '#5b626d', plinth: '#a89c84', glass: '#26303f',
    houses: Object.freeze([
      house(9.6, '#cdbf9f', '#5b626d', '#e9e0cc', ['shop', 'MAISON DU 49.3 · HAUTE COUTURE', '#1c1c1c']),
      house(8, '#d2c5a6', '#5b626d', '#ece4d0', ['bar', 'CAFÉ DE LA MOTION DE CENSURE', '#6b1f2a']),
      house(6.4, '#c9bb9b', '#5b626d', '#e9e0cc', ['door', '', '#1f3a2a']),
      house(8.8, '#cfc2a3', '#5b626d', '#ece4d0', ['shop', 'LIBRAIRIE DES PROMESSES', '#1f3a5f']),
      house(7.2, '#cdbf9f', '#5b626d', '#e9e0cc', ['shop', 'PRESSING DES AFFAIRES', '#2e5d3a']),
      house(11.2, '#d2c5a6', '#5b626d', '#ece4d0', ['shop', 'PHARMACIE DE LA DISSOLUTION', '#1d7a4a']),
    ]),
  }),
});

/** The styles' names. */
export const STYLE_IDS = Object.freeze(Object.keys(STYLES));

/**
 * Where everything is in a style's atlas, in texture coordinates:
 * `houses[i] = { u0, u1, w }` (u grows along the street) and
 * `rows[name] = { v0, v1, h }` (v0 the row's foot, v1 its top; three's v
 * grows upwards). `plain` is a spot of house i's bare wall, for the walls'
 * sides: `plain(i) = [u, v]`.
 */
export function atlasLayout(styleId) {
  const style = STYLES[styleId]; if (!style) return null;
  const houses = []; let x = 0;
  for (const h of style.houses) { houses.push({ u0: x / ATLAS_M, u1: (x + h.w) / ATLAS_M, w: h.w }); x += h.w; }
  const rows = {};
  for (const [name, r] of Object.entries(ROWS)) rows[name] = { v0: 1 - (r.y + r.h) / ATLAS_H_M, v1: 1 - r.y / ATLAS_H_M, h: r.h };
  // a bare spot: the strip of wall between two floors' windows, 0.15 m in from the house's left edge
  const plain = i => [houses[i].u0 + 0.15 / ATLAS_M, 1 - (ROWS.floors.y + FLOORS_M / 2 - 0.05) / ATLAS_H_M];
  // What a shop offers the relief (streetwall.js), in the first ground row: `awning` the strip of its awning's stripes
  // { u0, u1, v0, v1 } and how far below the row's top it hangs (m), `sign` a spot of its fascia's plain colour [u, v].
  const vOf = m => 1 - (ROWS.ground.y + m) / ATLAS_H_M;
  const relief = i => {
    const h = style.houses[i], H = houses[i];
    if (h.shop[0] !== 'shop' && h.shop[0] !== 'bar') return null;
    return { awning: { u0: H.u0 + 0.3 / ATLAS_M, u1: H.u1 - 0.3 / ATLAS_M, v0: vOf(SHOP_TOP + 0.16), v1: vOf(SHOP_TOP - 0.1), drop: SHOP_TOP, inset: 0.3 / h.w }, sign: [H.u0 + 0.4 / ATLAS_M, vOf(0.7)] };
  };
  return { style, houses, rows, plain, relief };
}

// ---------- Drawing ----------
/** The context of the glow texture while an atlas is being drawn (null otherwise): lit() paints on it. */
let E = null;
/** Mark the rectangle as glowing after dark, in `color`. */
const lit = (x, y, w, h, color = '#ffd58a') => { if (E) { E.fillStyle = color; E.fillRect(x, y, w, h); } };
/** A small seeded generator: the atlas is the same on every device and every session. */
const lcg = seed => { let s = seed >>> 0 || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const shade = (hexColor, k) => {   // a colour made darker (k < 1) or lighter (k > 1)
  const n = parseInt(hexColor.slice(1), 16), f = v => Math.max(0, Math.min(255, Math.round(v * k)));
  return 'rgb(' + f(n >> 16) + ',' + f((n >> 8) & 255) + ',' + f(n & 255) + ')';
};

/** A wall's surface between x0 and x1 of a row: its colour, darker at the foot and under the top, with a few stains. */
function wall(c, x0, y0, w, h, color, rnd) {
  c.fillStyle = color; c.fillRect(x0, y0 - GUTTER_M / 2, w, h + GUTTER_M);   // into the gutters: a mip level finds the wall there
  const g = c.createLinearGradient(0, y0, 0, y0 + h);
  g.addColorStop(0, 'rgba(0,0,0,0.16)'); g.addColorStop(0.1, 'rgba(0,0,0,0)'); g.addColorStop(0.8, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.2)');
  c.fillStyle = g; c.fillRect(x0, y0, w, h);
  for (let i = 0; i < w * 1.5; i++) { c.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.06)'; c.fillRect(x0 + rnd() * w, y0 + rnd() * h, 0.2 + rnd() * 0.9, 0.08 + rnd() * 0.3); }
  // the party wall: a thin dark joint on the house's left, a light one on its right
  c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(x0, y0, 0.08, h); c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(x0 + w - 0.06, y0, 0.06, h);
}

/** An opening with its reveal: the hole, darker along its top and left where the wall's thickness shades it. */
function opening(c, x, y, w, h, fill) {
  c.fillStyle = fill; c.fillRect(x, y, w, h);
  c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(x, y, w, Math.min(0.18, h * 0.2)); c.fillRect(x, y, Math.min(0.12, w * 0.2), h);
}

/** A window of an upper floor: surround, glass with a pale reflection, shutters open or closed, sometimes a flower box. */
function windowOf(c, x, y, w, h, st, hs, rnd) {
  c.fillStyle = hs.trim; c.fillRect(x - 0.12, y - 0.14, w + 0.24, h + 0.3);                    // the surround
  c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x - 0.12, y + h + 0.16, w + 0.24, 0.1);         // the sill's shadow
  const closed = rnd() < 0.22;
  if (closed) {
    c.fillStyle = hs.shutter; c.fillRect(x, y, w, h);
    c.fillStyle = 'rgba(0,0,0,0.18)'; for (let i = 1; i < h / 0.16; i++) c.fillRect(x, y + i * 0.16, w, 0.04);
    c.fillStyle = 'rgba(0,0,0,0.4)'; c.fillRect(x + w / 2 - 0.02, y, 0.04, h);
  } else {
    opening(c, x, y, w, h, st.glass);
    c.fillStyle = 'rgba(255,255,255,0.16)'; c.beginPath(); c.moveTo(x + w * 0.15, y + h); c.lineTo(x + w * 0.55, y); c.lineTo(x + w * 0.8, y); c.lineTo(x + w * 0.4, y + h); c.fill();   // the sky in the glass
    c.fillStyle = hs.trim; c.fillRect(x + w / 2 - 0.03, y, 0.06, h); c.fillRect(x, y + h * 0.45, w, 0.05);   // the frame's bars
    if (rnd() < 0.3) { c.fillStyle = 'rgba(255,236,170,0.5)'; c.fillRect(x + 0.1, y + 0.2, w / 2 - 0.16, h - 0.3); }   // a curtain
    if (rnd() < 0.5) lit(x, y, w, h, ['#ffd58a', '#ffe2a8', '#ffc978', '#cfe0ff'][Math.floor(rnd() * 4)]);   // someone is home
    // the shutters, folded back on the wall, their slats and the shadow they throw
    for (const sx of [x - w / 2 - 0.06, x + w + 0.06]) {
      c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(sx + 0.06, y + 0.08, w / 2, h);
      c.fillStyle = hs.shutter; c.fillRect(sx, y, w / 2, h);
      c.fillStyle = 'rgba(0,0,0,0.18)'; for (let i = 1; i < h / 0.16; i++) c.fillRect(sx, y + i * 0.16, w / 2, 0.04);
    }
  }
  if (rnd() < 0.28) {   // a flower box on the sill
    c.fillStyle = '#6b4a2f'; c.fillRect(x - 0.05, y + h - 0.02, w + 0.1, 0.2);
    for (let i = 0; i < 7; i++) { c.fillStyle = ['#d94f4f', '#e98bb0', '#f2c94c', '#4f8f46'][Math.floor(rnd() * 4)]; c.beginPath(); c.arc(x + rnd() * w, y + h - 0.08 - rnd() * 0.12, 0.09, 0, 7); c.fill(); }
  }
}

/** Two floors of a town house, with a string course between them; `balcony` adds a run of ironwork under the lower windows. */
function floors(c, x0, y0, hs, st, rnd, balcony) {
  wall(c, x0, y0, hs.w, FLOORS_M, hs.wall, rnd);
  const n = Math.max(2, Math.round(hs.w / 2.6)), pitch = hs.w / n, ww = Math.min(1.25, pitch * 0.42), wh = 1.9;
  for (let f = 0; f < 2; f++) {
    const top = y0 + f * 3.2 + 0.62;
    for (let i = 0; i < n; i++) windowOf(c, x0 + pitch * (i + 0.5) - ww / 2, top, ww, wh, st, hs, rnd);
    // the string course under the floor, and the band of shade below it
    c.fillStyle = hs.trim; c.fillRect(x0, y0 + f * 3.2 + 3.02, hs.w, 0.14); c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(x0, y0 + f * 3.2 + 3.16, hs.w, 0.05);
  }
  if (balcony) {   // a balcony along the lower floor: the slab, the rail's bars, and its shadow on the wall
    const y = y0 + 3.2 + 0.62 + wh - 0.95;
    c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(x0 + 0.3, y + 1.05, hs.w - 0.6, 0.3);
    c.fillStyle = shade(hs.trim, 0.85); c.fillRect(x0 + 0.2, y + 0.92, hs.w - 0.4, 0.14);
    c.fillStyle = '#23262b'; c.fillRect(x0 + 0.2, y, hs.w - 0.4, 0.06);
    for (let bx = x0 + 0.25; bx < x0 + hs.w - 0.25; bx += 0.16) c.fillRect(bx, y, 0.035, 0.94);
  } else if (rnd() < 0.5) {   // a line of washing between two windows
    const y = y0 + 0.62 + wh + 0.35, xa = x0 + pitch * 0.5, xb = x0 + pitch * 1.5;
    c.strokeStyle = 'rgba(40,40,40,0.7)'; c.lineWidth = 0.03; c.beginPath(); c.moveTo(xa, y); c.quadraticCurveTo((xa + xb) / 2, y + 0.25, xb, y); c.stroke();
    for (let i = 0; i < 4; i++) { c.fillStyle = ['#ffffff', '#5d8fc9', '#e06c5a', '#f2d16b'][i]; c.fillRect(xa + (xb - xa) * (0.12 + i * 0.2), y + 0.1, 0.34, 0.45 + (i % 2) * 0.15); }
  }
}

/** A shop's name on its fascia, fitted to the width. */
function fascia(c, x, y, w, h, text, bg) {
  c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x, y + h, w, 0.1);
  c.fillStyle = bg; c.fillRect(x, y, w, h);
  if (!text) return;
  c.fillStyle = '#fff6dc'; c.textAlign = 'center'; c.textBaseline = 'middle';
  let size = h * 0.62; c.font = 'bold ' + size + 'px sans-serif';
  const tw = c.measureText(text).width; if (tw > w * 0.92) { size *= (w * 0.92) / tw; c.font = 'bold ' + size + 'px sans-serif'; }
  c.fillText(text, x + w / 2, y + h / 2 + 0.02);
}

/** The ground floor of a town house: a shop or a bar with its window and name, or a carriage door; `alt` is the blind version. */
function ground(c, x0, y0, hs, st, rnd, alt) {
  wall(c, x0, y0, hs.w, GROUND_M, hs.wall, rnd);
  const [kind, name, tint] = hs.shop, foot = y0 + GROUND_M;
  c.fillStyle = st.plinth; c.fillRect(x0, foot - 0.55, hs.w, 0.55); c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x0, foot - 0.12, hs.w, 0.12);   // the plinth, dirtier at the pavement
  if (kind === 'door' || alt) {
    // a carriage door with its fanlight, a small barred window, a poster or two
    const dw = Math.min(2.6, hs.w * 0.36), dx = x0 + hs.w * (alt ? 0.62 : 0.5) - dw / 2;
    c.fillStyle = hs.trim; c.fillRect(dx - 0.2, y0 + 0.75, dw + 0.4, GROUND_M - 0.75);
    opening(c, dx, y0 + 0.95, dw, GROUND_M - 0.95, shade(tint, 0.9));
    c.fillStyle = 'rgba(0,0,0,0.28)'; c.fillRect(dx + dw / 2 - 0.03, y0 + 1.7, 0.06, GROUND_M - 1.7); for (const px of [0.18, 0.62]) c.fillRect(dx + dw * px, y0 + 2.0, dw * 0.2, GROUND_M - 2.4);
    c.fillStyle = st.glass; c.beginPath(); c.arc(dx + dw / 2, y0 + 1.7, dw / 2 - 0.1, Math.PI, 0); c.fill();
    if (rnd() < 0.6) lit(dx + 0.3, y0 + 1.1, dw - 0.6, 0.55);   // the fanlight
    const wx = x0 + (alt ? 0.9 : 0.7);
    if (wx + 1.3 < dx - 0.4) { c.fillStyle = hs.trim; c.fillRect(wx - 0.1, y0 + 1.5, 1.3, 1.6); opening(c, wx, y0 + 1.6, 1.1, 1.4, st.glass); c.fillStyle = '#23262b'; for (let i = 1; i < 6; i++) c.fillRect(wx + i * 0.18, y0 + 1.6, 0.035, 1.4); }
    for (let i = 0; i < 2; i++) { const px = dx + dw + 0.6 + i * 1.15; if (px + 0.9 > x0 + hs.w - 0.2) break; c.fillStyle = ['#f2ead2', '#d94f4f', '#3f6fa8', '#f2c94c'][Math.floor(rnd() * 4)]; c.fillRect(px, y0 + 1.9, 0.85, 1.2); c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(px + 0.1, y0 + 2.1, 0.65, 0.12); c.fillRect(px + 0.1, y0 + 2.4, 0.45, 0.08); }
    return;
  }
  // the shop: the fascia with its name, then the window and the door under an awning's shade
  fascia(c, x0 + 0.3, y0 + 0.55, hs.w - 0.6, 0.75, name, tint);
  const top = y0 + SHOP_TOP, h = foot - 0.55 - top, dw = 1.1, dx = x0 + hs.w - 0.5 - dw, ww = dx - 0.3 - (x0 + 0.5);
  // the window: a lit back wall, a floor line, and things on show
  opening(c, x0 + 0.5, top, ww, h, kind === 'bar' ? '#4a3524' : '#5a4a3a');
  c.fillStyle = kind === 'bar' ? 'rgba(255,200,120,0.55)' : 'rgba(255,236,190,0.6)'; c.fillRect(x0 + 0.7, top + 0.3, ww - 0.4, h * 0.5);
  c.fillStyle = 'rgba(0,0,0,0.3)'; c.fillRect(x0 + 0.5, top + h * 0.82, ww, h * 0.18);
  for (let i = 0; i < ww / 0.7; i++) { c.fillStyle = [tint, '#f2c94c', '#ffffff', '#d94f4f', '#4f8f46'][Math.floor(rnd() * 5)]; const bw = 0.25 + rnd() * 0.3, bh = 0.3 + rnd() * 0.6; c.fillRect(x0 + 0.75 + i * 0.7, top + h * 0.82 - bh, bw, bh); }
  c.fillStyle = 'rgba(255,255,255,0.14)'; c.beginPath(); c.moveTo(x0 + 0.5 + ww * 0.1, top + h); c.lineTo(x0 + 0.5 + ww * 0.4, top); c.lineTo(x0 + 0.5 + ww * 0.55, top); c.lineTo(x0 + 0.5 + ww * 0.25, top + h); c.fill();
  c.fillStyle = hs.trim; for (let i = 1; i < Math.round(ww / 1.6); i++) c.fillRect(x0 + 0.5 + i * ww / Math.round(ww / 1.6) - 0.03, top, 0.06, h);
  lit(x0 + 0.5, top, ww, h, kind === 'bar' ? '#ffb866' : '#ffe6b0'); lit(x0 + 0.3, y0 + 0.55, hs.w - 0.6, 0.75, '#6b5a40');   // the shop stays lit, its sign faintly
  // the door
  opening(c, dx, top, dw, foot - top, shade(tint, 0.7)); c.fillStyle = st.glass; c.fillRect(dx + 0.15, top + 0.25, dw - 0.3, (foot - top) * 0.5);
  // the awning: stripes, and the shade it lays on the top of the window
  c.fillStyle = 'rgba(0,0,0,0.28)'; c.fillRect(x0 + 0.3, top, hs.w - 0.6, 0.45);
  for (let sx = x0 + 0.3, i = 0; sx < x0 + hs.w - 0.3; sx += 0.4, i++) { c.fillStyle = i % 2 ? '#fff6dc' : tint; c.fillRect(sx, top - 0.12, Math.min(0.4, x0 + hs.w - 0.3 - sx), 0.3); }
}

/** A town house's eave: the cornice and its shade, then rows of tiles (or zinc) rising to the ridge. */
function eave(c, x0, y0, hs, st, rnd) {
  c.fillStyle = st.roof; c.fillRect(x0, y0 - GUTTER_M / 2, hs.w, EAVE_M + GUTTER_M);
  for (let r = 0; r < 7; r++) {   // the rows of tiles, each a little darker at its foot
    const ry = y0 + r * 0.24; c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(x0, ry + 0.19, hs.w, 0.05);
    for (let tx = x0 + (r % 2) * 0.15; tx < x0 + hs.w; tx += 0.3) { c.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)'; c.fillRect(tx, ry, 0.28, 0.19); }
  }
  // the cornice under the roof, with the wall's colour below it and the shade the roof's overhang throws
  c.fillStyle = hs.wall; c.fillRect(x0, y0 + 1.75, hs.w, EAVE_M - 1.75 + GUTTER_M / 2);
  c.fillStyle = hs.trim; c.fillRect(x0, y0 + 1.68, hs.w, 0.2); c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(x0, y0 + 1.88, hs.w, 0.22);
  // a chimney stack and a dormer's dark mouth, here and there
  if (rnd() < 0.7) { const cx = x0 + 0.6 + rnd() * (hs.w - 1.8); c.fillStyle = shade(hs.wall, 0.8); c.fillRect(cx, y0 + 0.1, 0.8, 1.2); c.fillStyle = 'rgba(0,0,0,0.3)'; c.fillRect(cx, y0 + 0.1, 0.8, 0.14); }
  if (rnd() < 0.6) { const cx = x0 + 0.6 + rnd() * (hs.w - 2.2); c.fillStyle = hs.trim; c.fillRect(cx, y0 + 0.55, 1.2, 1.1); opening(c, cx + 0.15, y0 + 0.7, 0.9, 0.85, st.glass); if (rnd() < 0.4) lit(cx + 0.15, y0 + 0.7, 0.9, 0.85); }
}

// ---------- The park's style: a clipped hornbeam wall ----------
/** Foliage: a mass of the hedge's green with clusters of lighter and darker leaves, and the trellis' faint lattice. */
function foliage(c, x0, y0, w, h, color, rnd) {
  c.fillStyle = color; c.fillRect(x0, y0 - GUTTER_M / 2, w, h + GUTTER_M);
  for (let i = 0; i < w * h * 9; i++) { c.fillStyle = rnd() < 0.4 ? 'rgba(20,50,18,0.2)' : 'rgba(190,230,130,0.24)'; c.beginPath(); c.arc(x0 + rnd() * w, y0 + rnd() * h, 0.1 + rnd() * 0.22, 0, 7); c.fill(); }
  c.strokeStyle = 'rgba(0,0,0,0.08)'; c.lineWidth = 0.03;
  for (let i = 0; i <= w / 0.8; i++) { c.beginPath(); c.moveTo(x0 + i * 0.8, y0); c.lineTo(x0 + i * 0.8, y0 + h); c.stroke(); }
  for (let j = 0; j <= h / 0.8; j++) { c.beginPath(); c.moveTo(x0, y0 + j * 0.8); c.lineTo(x0 + w, y0 + j * 0.8); c.stroke(); }
}
function parkGround(c, x0, y0, hs, st, rnd, alt) {
  const foot = y0 + GROUND_M, [kind, what, tint] = hs.shop;
  if (kind === 'gate' && !alt) {
    // the park's stone wall, and a gilded gate between two piers, the allée beyond it
    c.fillStyle = st.plinth; c.fillRect(x0, y0 - GUTTER_M / 2, hs.w, GROUND_M + GUTTER_M);
    c.strokeStyle = 'rgba(90,80,60,0.3)'; c.lineWidth = 0.03;
    for (let j = 0; j < 8; j++) { c.beginPath(); c.moveTo(x0, y0 + j * 0.6); c.lineTo(x0 + hs.w, y0 + j * 0.6); c.stroke(); for (let i = 0; i < hs.w / 1.2; i++) { c.beginPath(); c.moveTo(x0 + i * 1.2 + (j % 2) * 0.6, y0 + j * 0.6); c.lineTo(x0 + i * 1.2 + (j % 2) * 0.6, y0 + j * 0.6 + 0.6); c.stroke(); } }
    c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(x0, y0, hs.w, 0.3);
    const gw = 4.2, gx = x0 + hs.w / 2 - gw / 2;
    opening(c, gx, y0 + 0.5, gw, GROUND_M - 0.5, '#9cc7e8');
    c.fillStyle = '#7fae62'; c.fillRect(gx, y0 + 2.6, gw, GROUND_M - 2.6); c.fillStyle = '#d9cfa8'; c.beginPath(); c.moveTo(gx + gw * 0.2, foot); c.lineTo(gx + gw * 0.46, y0 + 2.6); c.lineTo(gx + gw * 0.54, y0 + 2.6); c.lineTo(gx + gw * 0.8, foot); c.fill();
    c.fillStyle = '#3f7038'; for (const sx of [0.08, 0.72]) c.fillRect(gx + gw * sx, y0 + 1.5, gw * 0.2, 1.3);
    c.fillStyle = tint; for (let bx = gx; bx <= gx + gw; bx += 0.3) c.fillRect(bx, y0 + 0.9, 0.05, GROUND_M - 0.9); c.fillRect(gx, y0 + 0.9, gw, 0.1); c.fillRect(gx, y0 + 2.5, gw, 0.08);
    for (const px of [gx - 0.7, gx + gw]) { c.fillStyle = shade(st.plinth, 0.92); c.fillRect(px, y0 + 0.2, 0.7, GROUND_M - 0.2); c.fillStyle = tint; c.beginPath(); c.arc(px + 0.35, y0 + 0.2, 0.3, 0, 7); c.fill(); }
    return;
  }
  foliage(c, x0, y0, hs.w, GROUND_M, hs.wall, rnd);
  c.fillStyle = st.plinth; c.fillRect(x0, foot - 0.4, hs.w, 0.4); c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x0, foot - 0.46, hs.w, 0.06);
  // an arched niche cut into the hedge: a statue or a vase on a pedestal, or the opening of an allée
  const nw = alt ? 1.8 : 2.6, nx = x0 + hs.w / 2 - nw / 2, top = y0 + 1.1;
  c.fillStyle = what === 'alley' ? '#9cc7e8' : '#1f3d1c'; c.beginPath(); c.moveTo(nx, foot - 0.4); c.lineTo(nx, top + nw / 2); c.arc(nx + nw / 2, top + nw / 2, nw / 2, Math.PI, 0); c.lineTo(nx + nw, foot - 0.4); c.fill();
  c.fillStyle = 'rgba(0,0,0,0.35)'; c.beginPath(); c.moveTo(nx, foot - 0.4); c.lineTo(nx, top + nw / 2); c.arc(nx + nw / 2, top + nw / 2, nw / 2, Math.PI, Math.PI * 1.5); c.lineTo(nx + nw / 2, top + 0.22); c.arc(nx + nw / 2, top + nw / 2, nw / 2 - 0.22, Math.PI * 1.5, Math.PI, true); c.lineTo(nx + 0.22, foot - 0.4); c.fill();
  if (what === 'alley') {   // the allée beyond: lawn, a pale path running away, two rows of trees
    c.fillStyle = tint; c.fillRect(nx + 0.22, y0 + 2.9, nw - 0.44, foot - 0.4 - (y0 + 2.9));
    c.fillStyle = '#e3d9b4'; c.beginPath(); c.moveTo(nx + nw * 0.25, foot - 0.4); c.lineTo(nx + nw * 0.47, y0 + 2.9); c.lineTo(nx + nw * 0.53, y0 + 2.9); c.lineTo(nx + nw * 0.75, foot - 0.4); c.fill();
    c.fillStyle = '#2f5a2c'; for (const sx of [0.12, 0.7]) c.fillRect(nx + nw * sx, y0 + 2.0, nw * 0.18, 1.2);
  } else {
    c.fillStyle = shade(tint, 0.85); c.fillRect(nx + nw / 2 - 0.4, foot - 1.3, 0.8, 0.9);
    c.fillStyle = tint;
    if (what === 'vase') { c.beginPath(); c.ellipse(nx + nw / 2, foot - 1.75, 0.38, 0.5, 0, 0, 7); c.fill(); c.fillRect(nx + nw / 2 - 0.3, foot - 2.4, 0.6, 0.14); }
    else { c.fillRect(nx + nw / 2 - 0.22, foot - 2.5, 0.44, 1.2); c.beginPath(); c.arc(nx + nw / 2, foot - 2.72, 0.24, 0, 7); c.fill(); c.fillRect(nx + nw / 2 - 0.5, foot - 2.3, 1.0, 0.16); }
    c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(nx + nw / 2, foot - 2.5, 0.22, 1.2);
  }
}
/** The trees behind the hedge: trunks at the foot, then the canopy's masses. */
function parkFloors(c, x0, y0, hs, st, rnd) {
  foliage(c, x0, y0, hs.w, FLOORS_M, shade(hs.wall, 0.92), rnd);
  for (let i = 0; i < hs.w / 1.1; i++) { const cx = x0 + rnd() * hs.w, cy = y0 + rnd() * FLOORS_M * 0.8, r = 0.7 + rnd() * 0.9; c.fillStyle = rnd() < 0.5 ? 'rgba(120,180,90,0.25)' : 'rgba(15,40,14,0.3)'; c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fill(); }
  c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(x0, y0 + FLOORS_M - 0.5, hs.w, 0.5);
}
function parkEave(c, x0, y0, hs, st, rnd) {
  foliage(c, x0, y0, hs.w, EAVE_M, shade(hs.wall, 1.08), rnd);
  c.fillStyle = 'rgba(255,255,220,0.14)'; c.fillRect(x0, y0, hs.w, 0.5);   // the clipped top catches the light
  c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(x0, y0 + EAVE_M - 0.3, hs.w, 0.3);
}

/** Draw a style's whole atlas on a 2D context whose unit is the metre; `glow` (optional) is the context that takes what is lit after dark. */
export function drawAtlas(c, styleId, glow = null) {
  E = glow;
  try { paint(c, styleId); } finally { E = null; }
}
function paint(c, styleId) {
  const st = STYLES[styleId], rnd = lcg(STYLE_IDS.indexOf(styleId) * 7919 + 17), park = st.kind === 'park';
  let x = 0;
  for (const hs of st.houses) {
    (park ? parkGround : ground)(c, x, ROWS.ground.y, hs, st, rnd, false);
    (park ? parkGround : ground)(c, x, ROWS.ground2.y, hs, st, rnd, true);
    if (park) { parkFloors(c, x, ROWS.floors.y, hs, st, rnd); parkFloors(c, x, ROWS.floors2.y, hs, st, rnd); parkEave(c, x, ROWS.eave.y, hs, st, rnd); }
    else { floors(c, x, ROWS.floors.y, hs, st, rnd, false); floors(c, x, ROWS.floors2.y, hs, st, rnd, true); eave(c, x, ROWS.eave.y, hs, st, rnd); }
    x += hs.w;
  }
}

const cache = new Map();
/** Whether a style's walls glow after dark (a town's do; a park's hedge does not). */
export const glows = styleId => STYLES[styleId]?.kind === 'town';
/**
 * The atlas of a style at this detail level, `{ map, glow }`: drawn once and
 * kept for the session (a circuit's walls, race after race, share it). `map`
 * repeats along the street; `glow` is the emissive map at half its size
 * (null for a style that does not glow). Headless: empty textures.
 */
export function facadeAtlas(styleId) {
  const s = atlasScale(), key = styleId + '@' + s;
  let t = cache.get(key);
  if (!t) {
    let glow = null;
    const map = canvasTexture(Math.round(ATLAS_M * s), Math.round(ATLAS_H_M * s), c => {
      c.setTransform(s, 0, 0, s, 0, 0);
      if (!glows(styleId)) { drawAtlas(c, styleId); return; }
      // the glow is drawn by the same pass on a canvas of its own, half the size
      const g = s / 2, cv = document.createElement('canvas'); cv.width = Math.round(ATLAS_M * g); cv.height = Math.round(ATLAS_H_M * g);
      const e = cv.getContext('2d'); e.fillStyle = '#000'; e.fillRect(0, 0, cv.width, cv.height); e.setTransform(g, 0, 0, g, 0, 0);
      drawAtlas(c, styleId, e);
      glow = new THREE.CanvasTexture(cv);
    });
    if (glows(styleId) && !glow) glow = new THREE.Texture();   // headless
    for (const x of [map, glow]) if (x) { x.wrapS = THREE.RepeatWrapping; x.wrapT = THREE.ClampToEdgeWrapping; }
    map.anisotropy = 4;
    cache.set(key, t = { map, glow });
  }
  return t;
}

const strips = new Map();
/**
 * A shop strip at this detail level, `{ map, glow }`: ATLAS_M metres of
 * ground floors on a texture that repeats along the street and holds one
 * floor in its height (1024 x 128 on « légers », twice that on
 * « détaillés »), with its glow for the night at half the size. Kept for the
 * session. Headless: empty textures.
 */
export function shopStrip(id) {
  const st = STRIPS[id]; if (!st) return null;
  const s = atlasScale(), key = id + '@' + s;
  let t = strips.get(key);
  if (!t) {
    const w = Math.round(ATLAS_M * s), h = Math.round(6.4 * s), draw = c => { const rnd = lcg(4099); let x = 0; for (const hs of st.houses) { ground(c, x, 0, hs, st, rnd, false); x += hs.w; } };
    let glow = null;
    const map = canvasTexture(w, h, c => {
      const cv = document.createElement('canvas'); cv.width = w / 2; cv.height = h / 2;
      const e = cv.getContext('2d'); e.fillStyle = '#000'; e.fillRect(0, 0, cv.width, cv.height); e.setTransform(s / 2, 0, 0, h / 2 / GROUND_M, 0, 0);
      c.setTransform(s, 0, 0, h / GROUND_M, 0, 0);
      E = e; try { draw(c); } finally { E = null; }
      glow = new THREE.CanvasTexture(cv);
    });
    glow = glow || new THREE.Texture();   // headless
    for (const x of [map, glow]) { x.wrapS = THREE.RepeatWrapping; x.wrapT = THREE.ClampToEdgeWrapping; }
    map.anisotropy = 4;
    strips.set(key, t = { map, glow });
  }
  return t;
}
