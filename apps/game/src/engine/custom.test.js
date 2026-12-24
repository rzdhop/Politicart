// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import { announcement, applyTuning, beginDraft, clearDraft, gameSettings, getCustom, getDraft, importDraft, loadCustom, normaliseRoster, setRoster } from './custom.js';
import { CFG } from './state.js';
import { BASE, CHARACTERS, powerCooldown } from './data.js';
import { defaultStyle } from './kartstyle.js';
import { G } from './state.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

afterEach(() => { localStorage.clear(); loadCustom(); });

describe('the cast in force', () => {
  it('drops the old per-browser workshop edits at load and plays the default cast', () => {
    localStorage.setItem('kr-custom', JSON.stringify({ chars: { victor: { name: 'Ancien' } }, ads: [] }));
    loadCustom();
    expect(localStorage.getItem('kr-custom')).toBeNull();
    expect(CHARACTERS[0].name).toBe(BASE[0].name);
    expect(getCustom()).toEqual({ chars: {}, ads: [] });
  });

  it('applies the server roster, kart defaults included, and marks the portraits stale', () => {
    G.thumbPoly = 'high';
    setRoster({ chars: { victor: { name: 'Jean Test', kart: '#FF0000', livery: PNG, style: { wheels: 'gold', number: 7 } } }, ads: [PNG] });
    const victor = CHARACTERS[0];
    expect(victor.name).toBe('Jean Test');
    expect(victor.title).toBe(BASE[0].title);
    expect(victor.kart).toBe(0xff0000);
    expect(victor.livery).toBe(PNG);
    expect(victor.style).toEqual({ wheels: 'gold', number: 7 });
    expect(defaultStyle(victor)).toMatchObject({ body: '#ff0000', wheels: 'gold', number: 7 });
    expect(CHARACTERS[1].style).toBeUndefined();
    expect(getCustom().ads).toEqual([PNG]);
    expect(G.thumbPoly).toBeNull();
  });

  it('goes back to the default cast, style included, when the roster no longer names a character', () => {
    setRoster({ chars: { victor: { name: 'Jean Test', style: { wheels: 'gold' } } } });
    setRoster({ chars: {}, ads: [] });
    expect(CHARACTERS[0].name).toBe(BASE[0].name);
    expect(CHARACTERS[0].style).toBeUndefined();
    expect(CHARACTERS[0].livery).toBeNull();
  });

  it('degrades a malformed answer to the default cast instead of breaking', () => {
    for (const bad of [null, 'x', [], { kr: 'server' }, { chars: [] }, { chars: { victor: 'x' } }]) {
      setRoster(bad);
      expect(CHARACTERS[0].name).toBe(BASE[0].name);
    }
    expect(normaliseRoster({
      chars: { victor: { name: 5, suit: 'red', kart: '#12345g', livery: 'javascript:x', style: { wheels: 'square', pods: false } }, nobody: { name: 'X' } },
      ads: ['http://evil/x.png', PNG, 3],
    })).toEqual({ chars: { victor: { style: { pods: false } } }, ads: [PNG] });
  });
});

describe('the workshop draft', () => {
  it('starts from the cast in force and changes nothing in the game until it is saved', () => {
    setRoster({ chars: { victor: { name: 'Jean Test' } } });
    const d = beginDraft();
    expect(d).toEqual({ chars: { victor: { name: 'Jean Test' } }, ads: [] });
    d.chars.victor.name = 'Brouillon';
    expect(getCustom().chars.victor.name).toBe('Jean Test');
    expect(CHARACTERS[0].name).toBe('Jean Test');
  });

  it('clears to the default cast in the form only', () => {
    setRoster({ chars: { victor: { name: 'Jean Test' } } });
    beginDraft();
    clearDraft();
    expect(getDraft()).toEqual({ chars: {}, ads: [] });
    expect(CHARACTERS[0].name).toBe('Jean Test');
  });
});

describe('driving stats and cooldowns', () => {
  it('keeps the built-in stats in BASE, apart from the cast', () => {
    expect(BASE[0].stats).toEqual({ speed: 1, accel: 1, handling: 1, weight: 1 });
    expect(BASE[0].stats).not.toBe(CHARACTERS[0].stats);
    for (const [i, c] of CHARACTERS.entries()) expect(c.stats).toEqual(BASE[i].stats);
  });

  it('lays the admin’s stats and cooldown over the cast, and puts the built-in ones back', () => {
    const before = CHARACTERS[5].stats;                       // what a kart already racing holds
    setRoster({ chars: { lulu: { stats: { speed: 1.5, weight: 0.65 }, cdMult: 0.5 } } });
    expect(CHARACTERS[5].stats).toEqual({ ...BASE[5].stats, speed: 1.5, weight: 0.65 });
    expect(CHARACTERS[5].cdMult).toBe(0.5);
    expect(CHARACTERS[0].stats).toEqual(BASE[0].stats);
    expect(CHARACTERS[0].cdMult).toBe(1);
    expect(before).toEqual(BASE[5].stats);                    // never written in place
    expect(BASE[5].stats.speed).toBe(1.15);
    setRoster({ chars: {}, ads: [] });
    expect(CHARACTERS[5].stats).toEqual(BASE[5].stats);
    expect(CHARACTERS[5].cdMult).toBe(1);
  });

  it('holds untrusted figures within their ranges, to two decimals, and drops what is not a number', () => {
    const r = normaliseRoster({ chars: {
      victor: { stats: { speed: 9, accel: 0.1, handling: 1.234, weight: '1.2', grip: 1 }, cdMult: 40 },
      gege: { stats: { speed: NaN, accel: null }, cdMult: 1 },
      lulu: { stats: 'fast', cdMult: 0.2 },
      odile: { stats: [1.2] },
    } });
    expect(r.chars.victor).toEqual({ stats: { speed: 1.6, accel: 0.6, handling: 1.23 }, cdMult: 2 });
    expect(r.chars.gege).toBeUndefined();                     // nothing kept: no entry, and 1 is the default
    expect(r.chars.lulu).toEqual({ cdMult: 0.5 });
    expect(r.chars.odile).toBeUndefined();
  });

  it('multiplies a power’s cooldown, its own or the common one', () => {
    const lucie = CHARACTERS.find(c => c.id === 'lucie');     // her power recharges in 12 s
    expect(powerCooldown(CHARACTERS[0], CFG.powerCooldown)).toBe(24);
    expect(powerCooldown(lucie, CFG.powerCooldown)).toBe(12);
    setRoster({ chars: { victor: { cdMult: 0.5 }, lucie: { cdMult: 2 } } });
    expect(powerCooldown(CHARACTERS[0], CFG.powerCooldown)).toBe(12);
    expect(powerCooldown(lucie, CFG.powerCooldown)).toBe(24);
    expect(powerCooldown({ power: {} }, 30)).toBe(30);        // a character nobody tuned
  });

  it('takes the server’s figures at the start of a team race, ignoring what is out of range', () => {
    applyTuning([
      { id: 'victor', stats: { speed: 1.4, accel: 99, handling: '1', weight: 0.8 }, cdMult: 0.75 },
      { id: 'gege', stats: null, cdMult: 9 },
      { id: 'nobody', stats: { speed: 1.2 } },
      null, 'x',
    ]);
    expect(CHARACTERS[0].stats).toEqual({ ...BASE[0].stats, speed: 1.4, weight: 0.8 });
    expect(CHARACTERS[0].cdMult).toBe(0.75);
    expect(CHARACTERS[1].stats).toEqual(BASE[1].stats);
    expect(CHARACTERS[1].cdMult).toBe(1);
    for (const bad of [undefined, null, 'x', {}]) applyTuning(bad);
    expect(CHARACTERS[0].stats.speed).toBe(1.4);
    setRoster(getCustom());                                   // the roster in force again, as after any refresh
    expect(CHARACTERS[0].stats).toEqual(BASE[0].stats);
  });
});

describe('the game settings', () => {
  it('are the defaults until the admin sets some, and `game` stays out of an old roster', () => {
    expect(gameSettings()).toEqual({ announce: '', xpMult: 1, coinMult: 1 });
    expect(announcement()).toBe('');
    for (const game of [undefined, null, [], 'x', {}, { announce: '  ', xpMult: 1, coinMult: 1 }, { announce: 4, xpMult: '2' }]) {
      expect(normaliseRoster({ chars: {}, ads: [], game })).toEqual({ chars: {}, ads: [] });
    }
  });

  it('keeps a cleaned announcement and multipliers within 0.5..5', () => {
    expect(normaliseRoster({ game: { announce: ' <i>Salut</i>\n ', xpMult: 2, coinMult: 99, gravity: 3 } }).game).toEqual({ announce: 'iSalut/i', xpMult: 2, coinMult: 5 });
    expect(normaliseRoster({ game: { announce: 'a'.repeat(200), xpMult: 0.1 } }).game).toEqual({ announce: 'a'.repeat(140), xpMult: 0.5 });
    setRoster({ game: { announce: 'Week-end de campagne', coinMult: 1.5 } });
    expect(gameSettings()).toEqual({ announce: 'Week-end de campagne', xpMult: 1, coinMult: 1.5 });
    expect(getCustom().game).toEqual({ announce: 'Week-end de campagne', coinMult: 1.5 });
  });

  it('writes the title’s line: the announcement, then the multipliers that are not 1', () => {
    expect(announcement({ announce: 'Salut', xpMult: 1, coinMult: 1 })).toBe('Salut');
    expect(announcement({ announce: '', xpMult: 2, coinMult: 1 })).toBe('XP ×2');
    expect(announcement({ announce: '', xpMult: 1, coinMult: 0.5 })).toBe('Politicoins ×0,5');
    expect(announcement({ announce: 'Salut', xpMult: 2, coinMult: 1.5 })).toBe('Salut — XP ×2 · Politicoins ×1,5');
    setRoster({ game: { xpMult: 3 } });
    expect(announcement()).toBe('XP ×3');
  });

  it('carries the settings through a draft, and an import replaces the draft', () => {
    setRoster({ chars: { victor: { stats: { speed: 1.3 } } }, game: { announce: 'En force', xpMult: 2 } });
    const d = beginDraft();
    expect(d).toEqual({ chars: { victor: { stats: { speed: 1.3 } } }, ads: [], game: { announce: 'En force', xpMult: 2 } });
    d.game.announce = 'Brouillon'; d.chars.victor.stats.speed = 0.7;
    expect(gameSettings().announce).toBe('En force');
    expect(CHARACTERS[0].stats.speed).toBe(1.3);
    expect(importDraft({ chars: { gege: { cdMult: 3 } }, game: { coinMult: 2 }, extra: 1 })).toEqual({ chars: { gege: { cdMult: 2 } }, ads: [], game: { coinMult: 2 } });
    expect(getDraft().chars.victor).toBeUndefined();
    expect(gameSettings().announce).toBe('En force');         // the game only changes once the server has answered
    clearDraft();
    expect(getDraft()).toEqual({ chars: {}, ads: [] });
  });
});
