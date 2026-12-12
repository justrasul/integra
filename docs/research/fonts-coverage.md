# Font coverage for Kazakh, Russian and the tenge sign

Status: local-run evidence on **2026-12-12**, read from the installed packages. Nothing below is
quoted from memory.

## Packages

| Package | Version | Licence (package.json) | Source (package.json `repository`) |
|---|---|---|---|
| `@fontsource/geologica` | 5.3.0 | OFL-1.1 | github.com/fontsource/font-files, `fonts/google/geologica` |
| `@fontsource/ibm-plex-sans` | 5.3.0 | OFL-1.1 | github.com/fontsource/font-files, `fonts/google/ibm-plex-sans` |
| `@fontsource/ibm-plex-mono` | 5.3.0 | OFL-1.1 | github.com/fontsource/font-files, `fonts/google/ibm-plex-mono` |

Each package ships per-subset files (`files/<id>-<subset>-<weight>-normal.woff2` and `.woff`); for
Geologica the subsets are cyrillic, cyrillic-ext, greek, latin, latin-ext and vietnamese.

## Method

A small parser read the `cmap` table (formats 4 and 12) of every WOFF2 file (Brotli stream, WOFF2
table directory) and, separately, of every WOFF file (zlib per table). Both containers gave identical
code-point sets for every file. The same WOFF2 parser now lives in `tests/i18n-fonts.test.ts`, so the
result is re-checked on every test run against the files `fonts.css` actually serves.

## Result

Identical for every weight checked (Geologica 400–700, IBM Plex Sans 400–700, IBM Plex Mono 400–700):

| Subset | Kazakh letters with a glyph | Other characters checked |
|---|---|---|
| `cyrillic` | Ұ ұ І і (and the whole Russian alphabet) | № |
| `cyrillic-ext` | Ә ә Ғ ғ Қ қ Ң ң Ө ө Ү ү Һ һ | — |
| `latin` | — | « » — … ’ “ ” · € $ |
| `latin-ext` | — | ₸ ₽ |

Glyph counts per subset (400 weight): Geologica latin 228, latin-ext 239, cyrillic 108,
cyrillic-ext 89; IBM Plex Sans 232 / 208 / 106 / 99; IBM Plex Mono 229 / 210 / 108 / 75.

Nothing in the checked set (all Kazakh letters, the full Russian alphabet, ₸, №, typographic quotes
and dashes) is missing from the union of the four subsets in any family or weight.

## Consequences

1. **All four subsets are required.** Kazakh letters are split between `cyrillic` and
   `cyrillic-ext`, and the tenge sign is only in `latin-ext`. Dropping `latin-ext` would render ₸ in a
   fallback font; dropping `cyrillic-ext` would render Ә Ғ Қ Ң Ө Ү Һ in a fallback font.
2. **Each @font-face needs its subset's `unicode-range`.** The packages' per-subset CSS files
   (for example `latin-ext-400.css`) carry no `unicode-range`, so a page using them downloads every
   subset. The combined weight files (`400.css`) do carry ranges but also include greek and
   vietnamese. `pnpm i18n:pseudo` therefore generates `src/modules/i18n/fonts.css` with exactly the
   four subsets and the ranges from each package's `unicode.json`; the i18n lint fails when it is
   stale.
3. **Pseudo-locale accents** (`en-XA`) use Latin-1 Supplement and Latin Extended-A letters only, all
   inside the `latin` and `latin-ext` ranges, so pseudo-localised screens render in the real fonts
   (also checked by the test).
4. **Not covered:** Arabic, Hebrew and CJK. The right-to-left pseudo-locale uses mirrored Latin text,
   so it needs no Arabic font. A real right-to-left locale must add a font and repeat this check
   (skill `i18n-workflow`, invariant 9); until then the operating system's fonts are the fallback
   (`FONT_STACKS` in `src/modules/i18n/fonts.ts`).
