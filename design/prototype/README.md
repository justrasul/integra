# Clickable prototype site

A standalone static build of the thirteen UX/UI concept screens (`docs/UX.md`), published so the
owner can show the concept on any phone or laptop without access to the design canvas.

Live: https://tema-demo.vercel.app (open to anyone with the link, `noindex`).

This is design tooling, not application code. Nothing is saved or sent; all people, companies and
amounts on the screens are fictional.

## Layout

| Path | What |
|---|---|
| `screens/*.dc.html` | Screen sources, identical to the files on the design canvas |
| `site.mjs` | Screen order, groups and presenter notes in English, Russian and Kazakh |
| `runtime.js` | Small renderer for the screen templates and the presenter shell |
| `shell.css` | Presenter shell: top bar, screen list, device frame, notes |
| `build.mjs` | Builds `dist/` (git-ignored), optionally with a co-brand pack. No dependencies |
| `cobrand.mjs` | Reads and checks a co-brand pack and recolours text; `cobrand.d.mts` types it for the tests |
| `payload.mjs` | Prints the deployment request body for the hosting API |

## Commands

```sh
node design/prototype/build.mjs     # build dist/
node design/prototype/payload.mjs   # deployment payload, see the header of the file

TEMA_BRAND_DIR=<pack dir> node design/prototype/build.mjs   # co-branded build, see below

pnpm exec vitest run tests/prototype-build.test.ts            # build tests (also part of pnpm test)
```

`tests/prototype-build.test.ts` checks that the plain build matches the committed hash list
`tests/fixtures/prototype/plain-build.sha256` byte for byte, builds with a fictional pack, and runs
broken packs. When a screen, `site.mjs`, `runtime.js` or `shell.css` changes on purpose, refresh the
hash list with the command written in the test.

## Co-brand pack (optional)

The owner approved a co-brand lockup: TEMA stays the product brand and the parent brand appears as
a quiet "Powered by <parent brand>" with its own logo. The parent brand's name and logo never go into
tracked files (CLAUDE.md, rule 6). They live in a brand pack: a folder outside tracked files (for
example under the git-ignored `docs/private/`) that the build reads when `TEMA_BRAND_DIR` points at
it. The path may be absolute or relative to the repository root.

Without `TEMA_BRAND_DIR` the build is the plain TEMA site, byte for byte the same as before the pack
existed. With it the build:

- adds the lockup to the landing page (top bar, hero and footer) and to the presenter bar of every
  screen page. The bar makes room for it so that the screen title never has less room than in the
  plain build: "‹ All screens" is hidden below 800 px (the TEMA mark still links home), the screen
  counter below 700 px (it is also in the notes), and on a desktop the "fictional data" label gives
  way first. On a phone the bar shows only the logo, and "Powered by" stays for screen readers;
- embeds the logos as data URIs, so `dist/` stays a flat folder of text files;
- applies the pack's colour remap to everything it writes (pages, screen templates and their inline
  styles, `shell.css`, `site.js`, `runtime.js`): `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa` and
  `rgb()`/`rgba()` with integer channels, matched case-insensitively, alpha kept;
- if the pack names a brandbook, writes it as `brand.html` (clean URL `/brand`) and adds a
  "Brand and design system" card to the landing page.

The co-brand strings are in `site.mjs` with the other strings (keys starting with `brand`); the build
ships them only with a pack.

The pack's `cobrand.json` is shared with the application, which ignores the `prototype` section:

```json
{
  "name": "<parent brand name: alt text and 'Powered by <name>'>",
  "logo": { "onLight": "<logo file for light backgrounds>", "onDark": "<logo file for dark backgrounds>" },
  "prototype": {
    "logo": { "onLight": "<optional lighter copy for the site>", "onDark": "<optional lighter copy>" },
    "remap": { "#0C2C3A": "<parent ink>", "#06151C": "<...>" },
    "brandbook": "<optional HTML file>"
  }
}
```

- Every file named in `cobrand.json` sits in the pack folder itself.
- A pack that cannot be used (missing folder or file, invalid JSON, a logo that is not a PNG, a bad
  remap entry) stops the build with one line that names the file and the field; `dist/` is left as
  it was.
- `prototype.logo` is optional. Copies about 480 px wide keep every page light; without them the
  build embeds the logos from `logo`.
- `prototype.remap` maps TEMA palette colours to the co-brand palette. Write the lockup and any
  new styles in the TEMA palette; the remap recolours them with the rest. Every text/background pair
  the remap touches must still meet WCAG AA (4.5:1, or 3:1 for text from 24 px or bold from 18.66 px).
  The remap recolours any token that looks like a hex colour, so avoid keys whose short form
  (`#abc`) could also appear as plain text.
- `prototype.brandbook` is copied as it is apart from the remap. It is a design file: check it
  against the product rules before it goes into a pack (topic IDs `T-YYYY-NNNNNN`, the
  "Tema-meter" spelling of the locale, confidence as 0–1 with no invented bands, no unverified facts
  or made-up domains) and give it a link back to the landing page (`./`).

## How it works

- The build parses each screen template into a small tree and embeds it in a page together with the
  screen's own logic class. `runtime.js` re-renders the whole screen on every state change and keeps
  focus, caret position and uncontrolled input values.
- On a phone the screen fills the viewport and bottom bars stay in view. On a wide display phone
  screens sit in a device frame between the screen list and the presenter notes.
- The language switch on every screen is shared across pages (`localStorage`). `?lang=en|ru|kk`
  forces a language, which is useful when sharing a link.
- Links use clean URLs (`/today`, `/topic`, …) set up by the generated `vercel.json`.

## Updating

Change a screen on the canvas, copy the file into `screens/`, refresh the hash list (see Commands),
rebuild and deploy. If a screen is added, add it to `site.mjs`.
