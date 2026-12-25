import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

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
// The output is split into chunks (DEC-055) so a returning player downloads
// only what changed and a first visit paints the title before the heavy
// engine is parsed:
//   three          Three.js r128, the largest and the most stable dependency
//   react          React and ReactDOM
//   engine-race    the engine the game needs from the first frame: the race,
//                  the karts and their pilots (kart.js builds the race pilot
//                  from pilot.js, so the pilot modules sit here, not with the
//                  stage), the state, the network, the accounts
//   engine-stage   the select stage alone (preview.js and the hemicycle),
//                  loaded on demand through engine/stagegate.js; its drag
//                  input (stageinput.js) stays with the engine, the screens
//                  bind it before the stage is loaded
//   engine-box     the Politibox opening (lootbox.js), loaded on demand
//                  through engine/boxgate.js
//   screens-admin  the Workshop, the dashboard and the god console, which
//                  only the admin's session renders (React.lazy in ui/App.tsx)
// Everything else (the UI, the design system, game.js) is the entry chunk.
// The engine's foundation (state.js, primitives.js, util.js...) stays with the
// race rather than the entry so no two static chunks import each other: a
// chunk cycle would evaluate a module before the bindings its top-level code
// reads exist.
//
// Vite 8 bundles with rolldown, whose Rollup-style `manualChunks` also sweeps a
// captured module's dependencies into its group (Three.js ended up in the
// Politibox chunk), so the groups are written in rolldown's own
// `codeSplitting` form with that recursion off. No two static chunks import
// each other (checked by listing each chunk's imports), so the plain ESM
// evaluation order is enough and `strictExecutionOrder`, which would wrap
// every module in a lazy initialiser, is left off.
const codeSplitting = {
  includeDependenciesRecursively: false,
  groups: [
    { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/, priority: 10 },
    { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 10 },
    { name: 'engine-stage', test: /[\\/]src[\\/]engine[\\/](preview|hemicycle)\.js$/, priority: 5 },
    { name: 'engine-box', test: /[\\/]src[\\/]engine[\\/]lootbox\.js$/, priority: 5 },
    { name: 'screens-admin', test: /[\\/]src[\\/]ui[\\/](screens[\\/]AdminScreen|screens[\\/]DashboardScreen|GodConsole)\.tsx$/, priority: 5 },
    // One chunk per circuit's decor (engine/decor/index.js loads the chosen circuit's), and the props two circuits share.
    { name: 'decor-elysee', test: /[\\/]engine[\\/]decor[\\/]elysee\.js$/, priority: 5 },
    { name: 'decor-bourbon', test: /[\\/]engine[\\/]decor[\\/]bourbon\.js$/, priority: 5 },
    { name: 'decor-versailles', test: /[\\/]engine[\\/]decor[\\/]versailles\.js$/, priority: 5 },
    { name: 'decor-montmartre', test: /[\\/]engine[\\/]decor[\\/]montmartre(-props)?\.js$/, priority: 5 },
    { name: 'decor-marseille', test: /[\\/]engine[\\/]decor[\\/]marseille(-corniche|-port)?\.js$/, priority: 5 },
    { name: 'decor-props-elysee', test: /[\\/]engine[\\/]decor[\\/]elysee-props\.js$/, priority: 5 },           // the Élysée and the Palais Bourbon
    { name: 'decor-props-versailles', test: /[\\/]engine[\\/]decor[\\/]versailles-props\.js$/, priority: 5 },   // Versailles and Montmartre
    { name: 'engine-race', test: /[\\/]src[\\/]engine[\\/]/, priority: 1 },
  ],
};

export default defineConfig({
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
    // The maps are written but never referenced from the chunks: a browser
    // only fetches one when the developer tools ask for it.
    sourcemap: 'hidden',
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
  // The circuits' decor is fetched on demand in the browser; the tests build whole
  // circuits in one call, so every circuit's decor is registered ahead (decor/all.js).
  test: { environment: 'node', include: ['src/**/*.test.{js,ts,tsx}'], setupFiles: ['./src/engine/decor/all.js'] },
});
