// The page's shell, finished at build time: what index.html cannot say by
// itself because it names hashed files.
//
// Vite writes the entry's stylesheet and its static chunks into the page's
// head. This plugin, from the bundle it is handed:
//   - preloads the fonts the title sets (`fonts`), so they are fetched with
//     the stylesheet instead of after it has been parsed and a first layout
//     has asked for them;
//   - preloads the chunks the title always needs but reaches through a
//     dynamic import (`modules`: the select stage, its 3D backdrop), which
//     the browser would otherwise discover only once the entry has run;
//   - moves the stylesheet's <link> from the head to the STYLESHEET marker,
//     which index.html places right after the splash. A stylesheet in the
//     head blocks the first paint of the whole page; one in the body blocks
//     only what follows it, so the splash (styled inline) paints as soon as
//     the HTML is parsed. Nothing can flash unstyled: what follows the link is
//     empty until the entry script runs, and a script, module or not, waits
//     for the stylesheets declared before it;
//   - gives the splash its display font (`splashFont`): an inline @font-face
//     in a style element of its own, written just before the splash's (Vite
//     minifies the page's inline styles, so a marker inside one would not
//     survive), naming the hashed file, since the family the stylesheet
//     declares does not exist until the stylesheet is here.
// The page runs under `script-src 'self'` (apps/server/src/server.js), so
// everything here is markup: no inline script is ever written.
//
// Build only: the dev server serves the sources, where no file is hashed, the
// markers are inert comments and the stylesheet is injected by the entry.

/** Where the stylesheet link goes (an HTML comment in index.html). */
export const STYLESHEET = '<!--politikart:stylesheet-->';
/** The splash's own style element in index.html, before which its @font-face is written. */
export const SPLASH_STYLE = '<style id="splash-style">';
/** The family the splash's own face declares; index.html's splash rule names it first. */
export const SPLASH_FAMILY = 'Politikart Splash';

/** The one file of the bundle whose name matches `pattern`; throws when there is none, so a renamed font fails the build rather than the page. */
function find(names, pattern, what) {
  const file = names.find(n => pattern.test(n));
  if (!file) throw new Error(`politikart-shell: no ${what} in the build matches ${pattern}`);
  return file;
}

/**
 * The page with its stylesheet link moved to the STYLESHEET marker and the
 * splash's font declared before the splash's style. Pure, for the tests:
 * `html` is the page as Vite wrote it, `splashFile` the font's path from the
 * page (or null: no splash font).
 */
export function finishShell(html, splashFile) {
  const links = html.match(/<link rel="stylesheet"[^>]*>\n?/g) ?? [];
  if (!links.length) throw new Error('politikart-shell: the page has no stylesheet link to move');
  if (!html.includes(STYLESHEET)) throw new Error(`politikart-shell: index.html lost its ${STYLESHEET} marker`);
  let out = html;
  for (const link of links) out = out.replace(link, '');
  out = out.replace(STYLESHEET, links.map(l => l.trim()).join('\n'));
  if (splashFile) {
    if (!out.includes(SPLASH_STYLE)) throw new Error(`politikart-shell: index.html lost its ${SPLASH_STYLE} element`);
    // `block`, not `swap`: the title is one word in a display face, and showing it in Arial Black for the
    // one round trip the 8 kB file takes would make it jump. The rest of the splash paints meanwhile.
    out = out.replace(SPLASH_STYLE, `<style id="splash-font">@font-face{font-family:"${SPLASH_FAMILY}";src:url(${splashFile}) format("woff2");font-display:block;}</style>\n${SPLASH_STYLE}`);
  }
  return out;
}

/**
 * @param {{ fonts?: RegExp[], splashFont?: RegExp, modules?: RegExp[] }} options
 *   `fonts`: one pattern per font file to preload, matched against the
 *   bundle's file names (assets/<name>-<hash>.woff2); `splashFont`: the file
 *   the splash's title is set in (one of `fonts`, so it is fetched once);
 *   `modules`: one pattern per lazy chunk to modulepreload.
 */
export function shellPlugin({ fonts = [], splashFont, modules = [] } = {}) {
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
          // `crossorigin` is required: a font is always fetched in CORS mode, and a preload without it is fetched twice.
          tags.push({ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: true, href: './' + find(names, pattern, 'font') }, injectTo: 'head-prepend' });
        }
        // After Vite's own modulepreloads (the entry's static chunks), which the title cannot mount without.
        for (const pattern of modules) {
          tags.push({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: './' + find(names, pattern, 'chunk') }, injectTo: 'head' });
        }
        return { html: finishShell(html, splashFont ? './' + find(names, splashFont, 'font') : null), tags };
      },
    },
  };
}
