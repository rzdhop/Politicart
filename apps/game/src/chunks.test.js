// The cut of the build into chunks (scripts/chunks.mjs), checked against the
// sources: what the title downloads must not reach the race engine or a
// circuit's decor through a static import. A stray `import ... from
// './race.js'` in a screen would not break anything visibly; it would only
// put 60 kB back in front of the first paint, and make two chunks import
// each other. This test is what notices.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { codeSplitting, DECOR_CHUNKS, RACE_MODULES } from '../scripts/chunks.mjs';

const SRC = dirname(fileURLToPath(import.meta.url));
const ENGINE = join(SRC, 'engine');

/** The file a relative specifier names, from `from`. */
function resolveImport(from, spec) {
  const base = resolve(dirname(from), spec);
  for (const ext of ['', '.ts', '.tsx', '.js']) if (existsSync(base + ext) && statSync(base + ext).isFile()) return base + ext;
  return null;
}
/** The relative modules `file` imports: `{ statics, dynamics }` (CSS and packages left out). */
function importsOf(file) {
  const text = readFileSync(file, 'utf8');
  const pick = re => [...text.matchAll(re)].map(m => m[1]).filter(s => s.startsWith('.') && !s.endsWith('.css')).map(s => resolveImport(file, s)).filter(Boolean);
  return {
    statics: pick(/^\s*(?:import|export)\s(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm),
    dynamics: pick(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g),
  };
}
/** Every module reachable from `roots` through static imports alone. */
function staticClosure(roots) {
  const seen = new Set(), todo = [...roots];
  while (todo.length) { const f = todo.pop(); if (seen.has(f)) continue; seen.add(f); todo.push(...importsOf(f).statics); }
  return seen;
}
const engineFile = name => join(ENGINE, name + '.js');
const short = f => relative(SRC, f);

const race = new Set(RACE_MODULES.map(engineFile));
const decor = new Set(DECOR_CHUNKS.flatMap(([, modules]) => modules.map(m => engineFile('decor/' + m))));

describe('the build\'s chunks', () => {
  it('names modules that exist, each once', () => {
    for (const f of [...race, ...decor]) expect(existsSync(f), short(f)).toBe(true);
    expect(race.size).toBe(RACE_MODULES.length);
    expect([...race].filter(f => decor.has(f))).toEqual([]);
  });

  it('keeps the race engine and the circuits\' decor out of what the title downloads', () => {
    // the entry, and the chunks fetched before any race: the select stage and the Politibox
    const title = staticClosure([join(SRC, 'game.js'), engineFile('preview'), engineFile('lootbox')]);
    expect([...title].filter(f => race.has(f) || decor.has(f)).map(short)).toEqual([]);
  });

  it('reaches the race engine through its gate alone, and each circuit\'s decor through the registry alone', () => {
    const files = [];
    const walk = dir => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(js|ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) && e.name !== 'test-setup.js') files.push(p); } };
    walk(SRC);
    const admin = f => /[\\/]ui[\\/](GodConsole|screens[\\/](AdminScreen|DashboardScreen))\.tsx$/.test(f);   // a lazy chunk of the admin's, rendered in a race
    for (const f of files) {
      const { statics, dynamics } = importsOf(f);
      // only a race module (or the admin's lazy screens) imports a race module statically
      if (!race.has(f) && !decor.has(f) && !admin(f) && f !== engineFile('decor/all')) expect(statics.filter(t => race.has(t)).map(short), short(f) + ' imports the race engine statically').toEqual([]);
      // only a circuit's own decor (and decor/all.js, the tests' registration) imports a circuit's decor statically
      if (!decor.has(f) && f !== engineFile('decor/all')) expect(statics.filter(t => decor.has(t)).map(short), short(f) + ' imports a circuit\'s decor statically').toEqual([]);
      for (const t of dynamics) {
        if (race.has(t)) expect(short(f), 'the race engine is imported dynamically by its gate').toBe(short(engineFile('racegate')));
        if (decor.has(t)) expect(short(f), 'a circuit\'s decor is imported dynamically by the registry').toBe(short(engineFile('decor/index')));
      }
    }
    expect([...new Set(importsOf(engineFile('racegate')).dynamics.map(short))]).toEqual([short(engineFile('raceside'))]);
  });

  it('lists every module the race engine pulls in that the title does not already have', () => {
    const title = staticClosure([join(SRC, 'game.js'), engineFile('preview'), engineFile('lootbox')]);
    const pulled = [...staticClosure([engineFile('raceside')])].filter(f => f.startsWith(ENGINE) && !title.has(f));
    // a race-only module left off the list would be swept into the core chunk and downloaded before the title
    expect(pulled.filter(f => !race.has(f)).map(short)).toEqual([]);
    expect([...race].filter(f => !pulled.includes(f)).map(short)).toEqual([]);
  });

  it('gives every group a pattern that matches its own modules and no other group\'s', () => {
    const group = name => codeSplitting.groups.find(g => g.name === name);
    for (const f of race) expect(group('engine-race').test.test(f), short(f)).toBe(true);
    expect(group('engine-race').test.test(engineFile('state'))).toBe(false);
    for (const [name, modules] of DECOR_CHUNKS) {
      for (const m of modules) expect(group(name).test.test(engineFile('decor/' + m)), name + ' ' + m).toBe(true);
      expect(group(name).test.test(engineFile('decor/street')), name).toBe(false);
    }
    expect(group('decor-elysee').test.test(engineFile('decor/elysee-props'))).toBe(false);
    expect(group('engine-core').test.test(engineFile('state'))).toBe(true);
  });
});
