// The build's page shell (scripts/vite-shell.mjs): where the stylesheet's
// link and the splash's font end up, and that index.html still carries what
// the plugin looks for.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { finishShell, SPLASH_FAMILY, SPLASH_STYLE, STYLESHEET } from '../scripts/vite-shell.mjs';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
/** The page as Vite hands it to the plugin: its own tags first, the stylesheet among them. */
const built = '<script type="module" crossorigin src="./assets/index-a.js"></script>\n<link rel="stylesheet" crossorigin href="./assets/index-b.css">\n' + source;

describe('the page shell', () => {
  it('index.html keeps the stylesheet marker after the splash and before the canvas and the UI root', () => {
    const splash = source.indexOf('<div id="splash"'), marker = source.indexOf(STYLESHEET);
    expect(splash).toBeGreaterThan(-1);
    expect(marker).toBeGreaterThan(splash);
    expect(source.indexOf('<canvas id="c">')).toBeGreaterThan(marker);
    expect(source.indexOf('<div id="ui">')).toBeGreaterThan(marker);
    expect(source).toContain(SPLASH_STYLE);
    expect(source).toContain(`font-family:"${SPLASH_FAMILY}"`);
  });

  it('moves the stylesheet link below the splash, so the splash paints before the stylesheet arrives', () => {
    const out = finishShell(built, null);
    const link = '<link rel="stylesheet" crossorigin href="./assets/index-b.css">';
    expect(out.split(link)).toHaveLength(2);
    expect(out.indexOf(link)).toBeGreaterThan(out.indexOf('<div id="splash"'));
    expect(out.indexOf(link)).toBeLessThan(out.indexOf('<div id="ui">'));
    expect(out).not.toContain(STYLESHEET);
  });

  it('declares the splash font before the splash style, and writes no script', () => {
    const out = finishShell(built, './assets/lilita-one-core-x.woff2');
    const face = out.indexOf('<style id="splash-font">');
    expect(face).toBeGreaterThan(-1);
    expect(face).toBeLessThan(out.indexOf(SPLASH_STYLE));
    expect(out).toContain('url(./assets/lilita-one-core-x.woff2)');
    // The CSP is script-src 'self': every script of the page is a file.
    expect(out).not.toMatch(/<script(?![^>]*\ssrc=)/);
  });

  it('fails the build rather than ship a page whose stylesheet blocks the splash', () => {
    expect(() => finishShell(source, null)).toThrow(/no stylesheet link/);
    expect(() => finishShell(built.replace(STYLESHEET, ''), null)).toThrow(/marker/);
  });
});
