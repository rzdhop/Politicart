#!/usr/bin/env node
// Write the build's service worker, dist/sw.js: scripts/sw/worker.js with the
// list of the build's files ahead of it (the game's build script runs this
// after vite build and before the compression, so sw.js gets its .br/.gz).
//
//   node scripts/service-worker.mjs [dist]
//
// The kill switch: POLITIKART_SW=off npm run build
// writes scripts/sw/kill.js instead, a worker that deletes the caches and
// unregisters itself in every browser that kept the real one, and the page
// of that build registers nothing (vite.config.js reads the same variable).
// Deploy such a build to get rid of the worker; build without the variable
// to bring it back.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Whether the service worker is switched off for this build (`POLITIKART_SW=off`). */
export const swOff = (env = process.env) => /^(off|0|false|no)$/i.test(env.POLITIKART_SW ?? '');

/**
 * What a browser keeps: the hashed scripts, styles and fonts under assets/.
 * Left out, and fetched (then kept) only by who needs them: the source maps
 * and compressed siblings, the admin's screens, the fonts' full files (the
 * page sets its text in the `-core-` subsets, `unicode-range` asks for the
 * rest when a name needs it).
 */
export const precached = name => /^assets\/[^/]+\.(js|css|woff2)$/.test(name)
  && !/^assets\/(screens-admin|AdminScreen|DashboardScreen|GodConsole)-/.test(name)
  && !/^assets\/(lilita-one|nunito)-latin(-ext)?-/.test(name);

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else if (e.isFile()) out.push(p);
  }
  return out;
}

/**
 * The build in `dir` as the worker needs it: `{ version, files }`, `files`
 * relative to the page ('./' is the page), `version` a digest of the names
 * and of the page's bytes (the names are content hashes already).
 */
export function buildManifest(dir) {
  const names = walk(dir).map(f => relative(dir, f).split(sep).join('/')).filter(precached).sort();
  const hash = createHash('sha256').update(readFileSync(join(dir, 'index.html')));
  for (const n of names) hash.update('\n' + n);
  return { version: hash.digest('hex').slice(0, 12), files: ['./', ...names.map(n => './' + n)] };
}

/** The text of sw.js for the build in `dir`; `off` gives the kill switch. */
export function serviceWorkerSource(dir, { off = false } = {}) {
  if (off) return readFileSync(join(HERE, 'sw', 'kill.js'), 'utf8');
  return `const BUILD = ${JSON.stringify(buildManifest(dir))};\n` + readFileSync(join(HERE, 'sw', 'worker.js'), 'utf8');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? 'dist'), off = swOff();
  writeFileSync(join(dir, 'sw.js'), serviceWorkerSource(dir, { off }));
  console.log(off ? 'sw.js: the kill switch (POLITIKART_SW=off)' : `sw.js: ${buildManifest(dir).files.length} files kept, version ${buildManifest(dir).version}`);
}
