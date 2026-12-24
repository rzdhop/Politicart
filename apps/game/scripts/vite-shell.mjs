// The page's shell, finished at build time: what index.html cannot say by
// itself because it names hashed files.
//
// Vite writes the entry's stylesheet and its static chunks into the page. This
// plugin adds, from the bundle it is handed:
//   - a preload for the two fonts the title sets (the display face and the
//     body face), so they are fetched with the stylesheet instead of after it
//     has been parsed and a first layout has asked for them.
// The page runs under `script-src 'self'` (apps/server/src/server.js), so
// everything here is markup: no inline script is ever written.
//
// Build only: the dev server serves the sources, where no file is hashed.

/** The bundle's file whose name matches `pattern`, or undefined. */
const find = (names, pattern) => names.find(n => pattern.test(n));

/**
 * @param {{ fonts?: RegExp[] }} options  `fonts`: one pattern per font file to
 *   preload, matched against the bundle's file names (assets/<name>-<hash>.woff2).
 */
export function shellPlugin({ fonts = [] } = {}) {
  return {
    name: 'politikart-shell',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const names = Object.keys(ctx.bundle ?? {});
        const tags = [];
        for (const pattern of fonts) {
          const file = find(names, pattern);
          if (!file) throw new Error(`politikart-shell: no font in the build matches ${pattern}`);
          // `crossorigin` is required: a font is always fetched in CORS mode, and a preload without it is fetched twice.
          tags.push({ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: true, href: './' + file }, injectTo: 'head-prepend' });
        }
        return { html, tags };
      },
    },
  };
}
