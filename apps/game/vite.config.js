import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

import { codeSplitting } from './scripts/chunks.mjs';
import { swOff } from './scripts/service-worker.mjs';
import { shellPlugin } from './scripts/vite-shell.mjs';

// The design system's stylesheet, from its sources rather than from its build.
// packages/ui is built in Vite's library mode, which inlines every `url()` of
// the CSS: its dist/styles.css carries the four web fonts as base64 (right for
// a library, whose stylesheet cannot know the consumer's base path; see
// packages/ui/src/styles/fonts.css). An app does know its base path, so the
// game compiles the same sources itself and the fonts come out as hashed
// .woff2 files under assets/: cached for a year on their own, fetched in
// parallel with the stylesheet, and only the `unicode-range` subsets a page
// actually sets (latin-ext is fetched the day a player's name needs it).
// The library's own build, and what the design-sync tool reads, are unchanged.
const uiStyles = fileURLToPath(new URL('../../packages/ui/src/styles.css', import.meta.url));

// The game, as a Vite app.
//
// Before this it was a single HTML file with an inline script and Three.js from
// a CDN, which needed no build at all. The build step is the accepted cost of
// the React port (see .claude/DECISIONS.md DEC-003); stage 14 adds the GitHub
// Actions workflow that publishes the output.
//
// How the output is cut into chunks (DEC-055) is in scripts/chunks.mjs, with the test that checks it.

export default defineConfig({
  // POLITIKART_SW=off builds a page that registers no service worker, and a sw.js that removes the one a
  // browser kept (scripts/service-worker.mjs, the kill switch).
  define: { 'import.meta.env.VITE_SW_OFF': JSON.stringify(swOff() ? '1' : '') },
  plugins: [
    react(),
    // The two faces the title sets: the game's own cut of each font (src/fonts.css, scripts/subset-fonts.py).
    shellPlugin({
      fonts: [/[\\/]lilita-one-core-[^.\\/]+\.woff2$/, /[\\/]nunito-core-[^.\\/]+\.woff2$/],
      splashFont: /[\\/]lilita-one-core-[^.\\/]+\.woff2$/,
      // The title's 3D backdrop is the select stage (DEC-070): every visit needs the chunk.
      modules: [/[\\/]engine-stage-[^.\\/]+\.js$/],
    }),
  ],
  resolve: { alias: [{ find: /^@politikart\/ui\/styles\.css$/, replacement: uiStyles }] },
  // Relative asset paths, so the same build works both from the preview server
  // at / and from GitHub Pages under /Politicart/.
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // No source map in a build that is served: a map is the whole source, admin
    // screens included, and anyone could fetch it. POLITIKART_SOURCEMAP=1 writes
    // them (unreferenced from the chunks) for a build debugged locally; the game
    // server refuses to serve one either way.
    sourcemap: process.env.POLITIKART_SOURCEMAP ? 'hidden' : false,
    // Three.js r128 is a large single dependency; the default 500 kB warning
    // would fire on every build and teach us to ignore it.
    chunkSizeWarningLimit: 1200,
    // The same CSS baseline as the library's own build (packages/ui/vite.config.ts).
    // Left to its default, the minifier rewrites `@media (max-width:600px)` as
    // `(width<=600px)`, which Safari before 16.4 ignores: the phone layout
    // would silently not apply there.
    cssTarget: ['chrome100', 'edge100', 'firefox100', 'safari15'],
    // A font is never inlined, however small (the default inlines assets under
    // 4 kB as base64, which would put the 1.4 kB Lilita One latin-ext subset
    // back into the stylesheet for every visitor, used or not).
    assetsInlineLimit: file => (/\.woff2$/.test(file) ? false : undefined),
    rolldownOptions: { output: { codeSplitting } },
  },
  // Both servers are pinned to 127.0.0.1 with strictPort. Vite otherwise binds
  // to `localhost`, which resolves to ::1 on this machine, so anything waiting
  // on 127.0.0.1 -- the Playwright suite, for one -- is refused. strictPort
  // makes a port clash fail loudly instead of silently moving the server
  // somewhere the tests are not looking.
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  // Unit tests. Node environment by default, on purpose: the engine modules
  // under test have no DOM and keeping them that way is the point. The UI
  // tests opt into jsdom per file with a `@vitest-environment jsdom` docblock.
  // The circuits' decor and the race engine are fetched on demand in the browser; the
  // tests build whole circuits and start races in one call, so both are loaded ahead
  // (src/test-setup.js).
  test: { environment: 'node', include: ['src/**/*.test.{js,ts,tsx}'], setupFiles: ['./src/test-setup.js'] },
});
