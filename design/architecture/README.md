# Architecture page: 3D model and one-pager

One static page that shows how TEMA is built and what makes it different: an interactive 3D model
of the system on top, and a one-pager with the distinctive points, the journey of one topic and
charts below it. Made so that the owner can send one link that opens on any phone or laptop.

This is design tooling, not application code. Every number on the page comes from the repository
and names its source; modelled numbers say "model, not a measurement" and draft settings say
"draft". All people, companies and amounts in examples are fictional.

## Layout

| Path | What |
|---|---|
| `content.mjs` | Every fact on the page: layers, blocks, links, the journey, the distinctive points, the figures behind the charts and the source list. Each item carries its sources |
| `strings.mjs` | Interface text in English (source), Russian and Kazakh (machine draft), plus the one-sentence definition of TEMA with its sources |
| `page.mjs` | Pure renderer from content to HTML: the hero, the one-pager, the charts (hand-made SVG), the node sheet and the flat fallback diagram. Used by the build and in the browser |
| `scene.js` | The 3D model (Three.js): platform, floors, blocks, links, particles, the decision-log spiral and the checkpoint beacon |
| `app.js` | Browser wiring: language switch, the model, the journey, the node sheet, the view panel, chart tooltips |
| `style.css` | Mobile-first styles; tokens follow the application (`src/app/globals.css`) |
| `build.mjs` | Builds `dist/` (git-ignored), optionally with a co-brand pack |
| `payload.mjs` | Prints the deployment request body for the hosting API |

## Commands

```sh
node design/architecture/build.mjs          # build dist/
node design/architecture/payload.mjs        # deployment payload, see the header of the file
TEMA_BRAND_DIR=<pack dir> node design/architecture/build.mjs   # with the co-brand lockup

pnpm exec vitest run tests/architecture-build.test.ts          # build tests (also part of pnpm test)
```

The page uses JavaScript modules, which browsers do not load from `file://`. To look at a build
locally, serve the folder, for example `python3 -m http.server -d design/architecture/dist 8000`,
and open http://127.0.0.1:8000.

## What the build does

- Renders `index.html` in Russian (the owner's language); the reader can switch to Kazakh or
  English. The choice is kept in `localStorage` (`tema.lang`); `?lang=en|ru|kk` also works.
- Writes `content.js` and `strings.js` as data modules, copies `page.mjs`, `app.js` and `scene.js`.
- Copies Three.js (`three.module.js`, `three.core.js`, `OrbitControls.js` and its licence) from
  `node_modules/three` into `vendor/`; an import map in `index.html` points `three` there.
- Copies the application's fonts (Geologica, IBM Plex Sans, IBM Plex Mono from `@fontsource`) for
  the latin, latin-ext, cyrillic and cyrillic-ext subsets, which cover English, Russian and Kazakh.
- Writes `vercel.json` with `X-Robots-Tag: noindex, nofollow` and a content security policy that
  allows only the page's own files (and the import map by its hash). The page also has a robots meta
  tag. Nothing is loaded from another host at build time or at run time.

## The 3D model

- Floors from top to bottom: people, channels, application, AI and file processing, trust and data.
  They stand on a glowing platform: the Kazakhstan perimeter. Outside it: the external model API,
  the messenger's servers and the external witnesses.
- Colour and pattern show status: solid green-teal is built (Stage 0), amber stripes are being built
  now (Stage 1), a violet dashed ghost is planned (Stages 2–5).
- Only redacted text crosses the border, through the redaction gateway; the animation shows small
  redacted cards there and nowhere else. Red dashed lines are paths that are never allowed: they end
  at the wall.
- The decision log is a spiral of blocks on its block; it grows by one block at each journey step.
  The daily checkpoint pulses to the witnesses.
- Drag to rotate, pinch or scroll to zoom, tap a block for its sheet. "Play the journey" walks
  through ten steps with captions and sources (arrow keys, space, Esc). "View" toggles layers,
  filters by status and switches labels, links to the log and the border.
- With `prefers-reduced-motion` nothing moves by itself and camera moves are instant. Without WebGL
  the hero shows the same layers as a flat diagram; without JavaScript the page shows that diagram
  and the full text. The "Text version of the model" section lists every block in plain HTML.

## Co-brand pack (optional)

The same pack as the prototype site (`design/prototype/README.md`), read with the same loader
(`design/prototype/cobrand.mjs`). With `TEMA_BRAND_DIR` the page shows "Powered by" and the parent
brand's logo in the top bar and in the footer, and the pack's colour remap is applied to the
generated text files (not to Three.js or the fonts). The co-brand strings (keys starting with
`brand` in `strings.mjs`) ship only with a pack. A pack that cannot be used stops the build with
one line on stderr, before `dist/` is touched. The parent brand's name and logo never go into
tracked files (CLAUDE.md, rule 6).

## Deploying

Like the prototype: build, then send the payload to the hosting API with a token from the
environment. The page is a static folder, so any static host works; keep the headers from
`vercel.json` (noindex and the content security policy) when using another host.

## Changing the content

Facts change in `content.mjs` only, each with its `src` entries pointing at `sources`. Interface
text changes in `content.mjs` (`ui`) or `strings.mjs`, in all three languages; Kazakh stays marked
as a machine draft until a speaker reviews it. `tests/architecture-build.test.ts` fails if a number
on the page has no source, if the page loads anything from another host, or if a file the page
references is missing.

## Known limits

- Three.js is shipped unminified (about 2.1 MB before compression); the host compresses it.
- The Kazakh text is a machine draft.
- On slow graphics (software rendering, old phones) the model renders fewer pixels when frames stay
  slower than about 22 per second (device pixel ratio 2 → 1.5 → 1 → 0.75).
- Not published yet: there is no link until the page is deployed.
- The model shows the target design. Stage 1 parts are shown as being built and later stages as
  planned; the page must be rebuilt when `content.mjs` changes with the roadmap.
