#!/usr/bin/env python3
"""Cut the two web fonts down to the characters the game itself sets.

The design system ships Google's `latin` subsets of Lilita One and Nunito
(packages/ui/src/fonts): 211 and 230 characters, most of which a French game
never draws. This writes, for each, a "core" file holding only

  - Basic Latin (U+0020-007E),
  - the French letters, ligatures, quotes and spaces (FRENCH below),
  - every other character found in the game's own sources (the copy of
    apps/game, packages/ui and the messages of apps/server),

and src/fonts.css, which declares the core files as `@font-face` rules with
the exact `unicode-range` they cover. The game imports that sheet AFTER the
design system's: for one family, the last rule whose range holds a character
is the first one asked (CSS Fonts 4, 4.5), so the core file answers for the
game's copy, and the library's full `latin` and `latin-ext` files stay
declared behind it and are fetched only when a page sets a character the core
file lacks (a player called Søren or Łukasz). A missing character therefore
costs one more request, never a wrong font.

The output is committed (src/fonts/*.woff2, src/fonts.css): the build needs
neither Python nor the network. Run this again when the copy gains a
character outside the list, or when the library's fonts change:

    pip install fonttools brotli          # once; any recent version
    python3 apps/game/scripts/subset-fonts.py            # rewrite the files
    python3 apps/game/scripts/subset-fonts.py --check    # only report what the core files lack

`--check` exits 1 when a character of the sources that the full font has is
missing from the committed core file (it would still render, from the full
file; the check is there to keep the title on one small font request).

Layout features kept: kerning, ligatures, localised forms and mark
positioning (what Latin text uses); Nunito's fractions and contextual
alternates, which no rule of the stylesheet turns on, are dropped.
"""
import os
import re
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

GAME = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = os.path.dirname(os.path.dirname(GAME))
SOURCES = [GAME + '/src', GAME + '/index.html', REPO + '/packages/ui/src', REPO + '/apps/server/src']
FONTS = REPO + '/packages/ui/src/fonts'
OUT = GAME + '/src/fonts'
# family, the library's file, the core file, the CSS weight descriptor
FACES = [
    ('Lilita One', 'lilita-one-latin.woff2', 'lilita-one-core.woff2', '400'),
    ('Nunito', 'nunito-latin.woff2', 'nunito-core.woff2', '400 900'),
]
FRENCH = (
    'àâäçéèêëîïôöùûüÿœæÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸŒÆ'
    '«»’‘“”…–—·•×€°'
    '\u00a0\u202f\u2009'  # no-break space, narrow no-break space, thin space
)
FEATURES = ['kern', 'liga', 'locl', 'mark', 'mkmk', 'ccmp']


def source_chars():
    """Every printable character of the non-test sources."""
    chars = set()
    for root in SOURCES:
        files = [root] if os.path.isfile(root) else [
            os.path.join(d, f) for d, _, names in os.walk(root) for f in names
            if re.search(r'\.(js|ts|tsx|css|html)$', f) and '.test.' not in f and '.stories.' not in f
        ]
        for path in files:
            with open(path, encoding='utf-8') as fh:
                chars.update(fh.read())
    return {c for c in chars if ord(c) >= 0x20}


def unicode_range(codes):
    """[0x20, 0x21, 0x22, 0x41] -> 'U+20-22, U+41'."""
    out, codes = [], sorted(codes)
    start = prev = codes[0]
    for c in codes[1:] + [None]:
        if c is not None and c == prev + 1:
            prev = c
            continue
        out.append('U+%X' % start if start == prev else 'U+%X-%X' % (start, prev))
        if c is not None:
            start = prev = c
    return ', '.join(out)


def main():
    check = '--check' in sys.argv[1:]
    wanted = {ord(c) for c in source_chars() | set(FRENCH)} | set(range(0x20, 0x7F))
    rules, failed = [], False
    for family, full, core, weight in FACES:
        cmap = set(TTFont(os.path.join(FONTS, full)).getBestCmap())
        keep = sorted(wanted & cmap)
        if check:
            have = set(TTFont(os.path.join(OUT, core)).getBestCmap())
            lacking = [c for c in keep if c not in have]
            print('%s: %d characters wanted, %d missing from %s%s' % (
                family, len(keep), len(lacking), core, ' (' + ''.join(map(chr, lacking)) + ')' if lacking else ''))
            failed = failed or bool(lacking)
            continue
        options = subset.Options()
        options.flavor = 'woff2'
        options.layout_features = FEATURES
        font = TTFont(os.path.join(FONTS, full))
        subsetter = subset.Subsetter(options)
        subsetter.populate(unicodes=keep)
        subsetter.subset(font)
        os.makedirs(OUT, exist_ok=True)
        subset.save_font(font, os.path.join(OUT, core), options)
        print('%s: %d of %d characters, %d -> %d bytes' % (
            family, len(keep), len(cmap), os.path.getsize(os.path.join(FONTS, full)), os.path.getsize(os.path.join(OUT, core))))
        rules.append(
            "@font-face {\n  font-family: '%s';\n  font-style: normal;\n  font-weight: %s;\n  font-display: swap;\n"
            "  src: url('./fonts/%s') format('woff2');\n  unicode-range: %s;\n}\n" % (family, weight, core, unicode_range(keep)))
    if check:
        sys.exit(1 if failed else 0)
    with open(GAME + '/src/fonts.css', 'w', encoding='utf-8') as fh:
        fh.write(
            "/* GENERATED by scripts/subset-fonts.py -- do not edit; run the script instead.\n"
            " *\n"
            " * The game's own cut of the two web fonts: the characters its copy sets, and\n"
            " * nothing else. Imported after @politikart/ui's stylesheet (src/game.js), so\n"
            " * these rules are asked first for the characters in their `unicode-range`;\n"
            " * the library's full latin and latin-ext files stay declared behind them\n"
            " * and are fetched only for a character these files lack. */\n\n" + '\n'.join(rules))


if __name__ == '__main__':
    main()
