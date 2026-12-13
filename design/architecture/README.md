# Architecture page: 3D model and one-pager

One static page that shows how TEMA is built and what makes it different: an interactive 3D model
of the system on top, and a one-pager with the distinctive points, the journey of one topic and
charts below it. Made so that the owner can send one link that opens on any phone or laptop. A
"Defence" mode in the model and the section "How it is protected" show how the system is protected
and what is still open.

This is design tooling, not application code. Every number on the page comes from the repository
and names its source; modelled numbers say "model, not a measurement" and draft settings say
"draft". All people, companies and amounts in examples are fictional.

## Layout

| Path | What |
|---|---|
| `content.mjs` | Every fact on the page: layers, blocks, links, the journey, the distinctive points, the figures behind the charts, the security check (`security`) and the source list. Each item carries its sources |
| `strings.mjs` | Interface text in English (source), Russian and Kazakh (machine draft), plus the one-sentence definition of TEMA with its sources |
| `page.mjs` | Pure renderer from content to HTML: the hero, the one-pager, the charts (hand-made SVG), the security section and the Defence card, the node sheet and the flat fallback diagram. Used by the build and in the browser |
| `scene.js` | The 3D model (Three.js): platform, floors, blocks, links, particles, the decision-log spiral, the checkpoint beacon and the attack simulation of the Defence mode |
| `app.js` | Browser wiring: language switch, the model, the journey, the Defence mode, the node sheet, the view panel, chart tooltips |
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
  allows only the page's own files (and the import map by its hash): no inline script and no inline
  style, so the page has no `style` attribute anywhere (the widths of the Tema-meter band names are
  generated into `style.css`). The same file sets `Permissions-Policy` (camera, microphone,
  geolocation, payment, USB and the motion sensors off), `X-Content-Type-Options`,
  `Referrer-Policy`, `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy`. The page also
  has a robots meta tag. Nothing is loaded from another host at build time or at run time.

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
- Drag to rotate, pinch to zoom, tap a block for its sheet. The mouse wheel scrolls the page; it
  zooms the model only with Ctrl or ⌘ held (a trackpad pinch arrives that way). "Play the journey"
  walks through ten steps with captions and sources (arrow keys, space, Esc). "View" toggles layers,
  filters by status and switches labels, links to the log and the border. "Reset" leaves every mode
  and returns to the home view.
- With `prefers-reduced-motion` nothing moves by itself and camera moves are instant. Without WebGL
  the hero shows the same layers as a flat diagram in the flow of the page, and of the controls only
  "Defence" stays, because its cards work over the diagram. Without JavaScript the page shows that
  diagram and the full text, and no control that would do nothing (`@media (scripting: none)`). The
  "Text version of the model" section lists every block, and every attack of the Defence mode, in
  plain HTML.

## Defence mode and "How it is protected"

Both show the internal security check of Stage 0. They are a reading aid for that check, not an
audit certificate, and the page says so above the numbers: the check was made by automated probes
inside the project; an external penetration test is a Stage 5 item of the roadmap.

**Where the data comes from.** The record is `docs/security/stage-0-check.md`. Its facts are copied
into the `security` export of `content.mjs` (the date and commit of the check, the summary, the
numbers with units, the checks by area and result, the defences and the open items), each with
`src` entries that point at the record (source `secCheck`) and the section in it. Nothing else feeds
the mode: a number or a claim that is not in the record does not go on the page. Each defence has
one of three statuses, taken from the record:

| Status | Meaning | In the model | Never colour alone |
|---|---|---|---|
| `proven` | A probe or test tried the attack and the defence held | A full hexagonal shield flashes and the attack breaks up | Label "Proven by test" and the line of proof |
| `partial` | It holds in part; the record names what is open | A shield with amber stripes and a gap; a few sparks get through | Label "Holds in part" and the limit sentence |
| `not_built` | Planned, not built, so not checked | No shield: the attack ends at a violet dashed marker | Label "Not built yet" and the stage |

The fields `from` (where the attack starts: `outside`, or a block for an insider) and `at` (the
block where it is stopped) only stage the animation. They are presentation choices made for this
page, within the blocks the record names (`nodeIds`); they are not findings of the check.

**How the mode works.** "Defence" in the hero, next to "Play the journey", opens the first of the
attacks; the two modes, the node sheet and the view panel exclude each other. A red pulse travels
from the attacker's marker (outside the platform, or at an inside block) to the block that stops
it. The card under the model says the same in words: attack, defence, what the check showed, what
is still open, the source. Step with the buttons or the arrow keys; Space plays or pauses
automatic stepping (off by default, because the cards take time to read); Esc leaves. The camera
frames the path inside the part of the stage the card leaves free; on a phone, where the whole path
may not fit, it moves towards the place where the attack is stopped. With reduced motion the scene
is a still with the pulse at the shield. The simulation reuses one set of geometries, materials and
particle slots for every attack and allocates nothing per frame.

**The section "How it is protected"** (after the distinctive points) carries all of it as text, so
it is complete without JavaScript: the summary, the numbers with units and sources, one chart of
checks by area and result (stacked bars with direct labels, hue plus pattern, a text alternative and
a table), the defences as cards, the list "Still open" with severity and when, and the date, commit
and path of the record. "Show on the model" on a card opens that attack in the Defence mode.

To change it, change the record first, then `security` in `content.mjs`, in all three languages.
`tests/architecture-build.test.ts` fails if a defence has no source, an unknown status or a block
that is not in the model, if a partial or unbuilt one states no limit, if the numbers by area do not
add up to the totals, or if a number on the page differs from `content.mjs`. It also fails if a
proven or partial defence lights a block that is not built, or if the page (in any language) says
that nobody can change the log unnoticed while a high finding is open. Its browser checks open the
Defence mode at 360 × 740 with WebGL in all three languages, and without WebGL at 360 × 740,
390 × 844 and 1440 × 900: on every step the card stays on the screen, the "Still open" row shows its
label and first line without a scroll, the "More below" cue stands while the text goes on, and
without WebGL the block where the attack is stopped is on the screen and not under the card. They
need Playwright's Chromium (`pnpm exec playwright install chromium`) or `TEMA_TEST_CHROMIUM` set to
another Chromium build, and are skipped without one, as in CI's unit-test job.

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
references is missing. The titles of the sources and the places in them are quoted as they are in
the repository, in English, in every language of the page; the source list says so.

## Known limits

- Three.js is shipped unminified (about 2.1 MB before compression); the host compresses it.
- The Kazakh text is a machine draft.
- On slow graphics (software rendering, old phones) the model renders fewer pixels when frames stay
  slower than about 22 per second (device pixel ratio 2 → 1.5 → 1 → 0.75).
- A published copy is a static snapshot. It shows a change, the Defence mode included, only after
  the page is built and deployed again; the address is not recorded in tracked files.
- The Defence mode shows an internal check by automated probes at one commit. It is not an external
  penetration test, and Stage 1 parts were not checked because they do not exist yet. The record
  says its findings are reported with evidence and were not reproduced by a second pass.
- The speech chart plots one published figure for zero-shot Whisper large-v3 on Kazakh (≈32.4 %,
  read from a chart). The research note records 31.1 %, ≈32.4 % and 38.6 % for the same model in
  three sources; the chart note gives all three.
- Automatic stepping in the Defence mode is off until the reader presses play. A phone shows the
  card with its own scroll, because the proof and the limit are longer than the free space; the
  limit stands right under the attack, so its first lines are always in view, and "More below"
  marks the rest. Without WebGL the card is fixed to the bottom of the screen, takes the place of
  the "Defence" button and steps aside while the reader is in the one-pager.
- The model shows the target design. Stage 1 parts are shown as being built and later stages as
  planned; the page must be rebuilt when `content.mjs` changes with the roadmap.
