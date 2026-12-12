# Brand directions: independent judging

Date: 2026-12-12. Status: input for an owner decision; no direction is adopted yet.

Four brand-identity and design-system directions were generated with an external design model (Juice) from one
brief: A "Crystal", B "TA monogram", C "Registry", D "Cube". The generated pages are not stored in the repository
(they contain sample personal names). Four independent reviewers then judged every direction through one lens each,
with measurements (Playwright computed styles, WCAG 2.2 contrast formula, glyph fallback checks). Scores are 0–10 per lens.

| Direction | Accessibility and legibility | Fidelity to product rules | Three-language readiness | Fit for the audience and the brand job | Mean |
|---|---|---|---|---|---|
| A | 4.5 | 5 | 5 | 4 | 4.62 |
| B | 5 | 4 | 7 | 3.5 | 4.88 |
| C | 2 | 6 | 3 | 3.5 | 3.62 |
| D | 6.5 | 3 | 4 | 6.5 | 5.00 |

## Accessibility and legibility (WCAG 2.2 AA contrast, text size, touch targets, colour-only meaning, all-caps, 390px reflow)

Ranking for accessibility and legibility: D (6.5) > B (5) > A (4.5) > C (2).

D has by far the strongest contrast system: 2% of text items fail, against 41–46% for the others. Its phone mockup is the only true 1:1 frame at 390x844. Its defects can be fixed. The mandatory AI label next to the Tema-meter fails at 3.54:1 and 10px. The page overflows by 51px at 390. Buttons are 41px and the preset buttons are 25px. Most of the mono uppercase labels are 10–11px. The four-colour Tema-meter has a red–green boundary at 1.77:1, no legend in the phone, and a marker that does not match the score (58% vs 78).

A and B both rely on light-grey secondary text tokens that fail AA. A: #999 at 2.85:1, #888 at 3.54:1. B: #919491 at 3.07:1, #777 at 4.48:1. Both put the expected-vs-confirmed money labels below 4.5:1 (A at 10px and 3.54:1; B at 4.48:1). Both overflow slightly at 390 (6px and 12px). B also marks the current audit-log row only by colour.

C fails on several counts. 96% of characters are rendered uppercase, including paragraphs. There are 144 text items under 12px, down to 8px in the phone money labels. All 38 controls are under 44px, and 28 are under 24px. At 390 and 320 the page is 608px wide (218px overflow) in every section.

Shared across all four: input borders are 1.16–1.36:1 against 3:1 required. Tema-meter tracks (the unfilled part of the bar) are 1.07–1.54:1 against their background. There is no designed focus style; all four rely on the browser default ring. Kazakh and English samples have no lang attributes.

Outside this lens: all four call the log immutable, which the project forbids. A says 'Неизменяемая цепочка хэшей', B 'Неизменяемый лог', C 'НЕИЗМЕНЯЕМЫЙ ЖУРНАЛ', D 'неизменяемого журнала' and 'НЕИЗМЕНЯЕМАЯ ИСТОРИЯ ДЕЙСТВИЙ'.

Files:
- Audit script: /tmp/claude-0/s/970316389334/scratchpad/judge/a11y.js
- Raw data: /tmp/claude-0/s/970316389334/scratchpad/judge/out/report.json
- Analysis scripts: /tmp/claude-0/s/970316389334/scratchpad/judge/analyze.py and /tmp/claude-0/s/970316389334/scratchpad/judge/analyze2.py
- 390px overflow screenshots: /tmp/claude-0/s/970316389334/scratchpad/judge/out/{A,B,C,D}-390-overflow.png

### A — 4.5

Must fix:

- Darken the secondary text tokens. #999 (2.85:1) and #888 (3.54:1) must not be used for text. Use at least #666 on white (5.74:1) and #595959 or darker on the #f7f7f5–#f7f7f7 panels. Re-test the hero lead, section descriptions, labels, hashes and '/ 100'.
- Ghost button text #aaa (2.17:1) must reach 4.5:1.
- Phone money labels (expected / confirmed): at least 12px and 4.5:1. Today they are 10px at 3.54:1.
- Input and secondary-button borders must reach 3:1 against their surface (today 1.16:1). The Tema-meter track must reach 3:1 against the card (today 1.07:1).
- Touch targets of at least 44px: phone action buttons (42px), the back control (18.8px span, should become a real button), language tabs (29px).
- Remove the 390px overflow (.comp-card ends at 396; scrollWidth 396 at both 390 and 320).
- Phone AI tag must be at least 12px (today 11px).
- Add lang='kk' and lang='en' to the Kazakh and English samples.

### B — 5

Must fix:

- Darken --ink-muted #919491 (3.07:1), --ink-desc #999 (2.85:1) and --ink-body-muted #777 (4.48:1) to at least #666 for any text under 24px.
- On dark surfaces, lighten #888, #8c8c88 and #92928e to at least 4.5:1 on #363633 and #242522 (today 3.42–4.35:1).
- Phone money labels must reach at least 4.5:1 (today 4.48:1).
- The current audit-log entry needs a text or icon cue, not only the orange dot.
- Non-text uses of the accent must reach 3:1 (#ff6419 is 2.96:1 on white). The Tema-meter track must reach 3:1 against the stage (today 1.33:1). Input borders must reach 3:1 (today 1.36:1).
- Touch targets of at least 44px: meter buttons (32px), 'Войти' (40px), phone log row (43px).
- Remove the 390px overflow (scrollWidth 402).
- Phone AI tag and eyebrow must be at least 12px (today 11px).
- Add a designed focus style that is visible on the dark stage.
- Add lang attributes to the KZ and EN samples.

### C — 2

Must fix:

- Rebuild the layout so the page reflows at 390 and 320 with no horizontal scroll (today the scrollWidth is 608 at both).
- Drop uppercase for body and paragraph text (96% of characters are caps today). Keep caps only for labels of three words or fewer, with added tracking.
- Raise the type floor: at least 12px for labels and 14–16px for body. Phone money labels are 8px today; the AI label and stage badge are 9px.
- Fix contrast: #aaa (2.20:1) and #777 on paper (4.25:1) need to be at least #666. The phone #999 (2.73:1), the reject button #ff3b00 (3.39:1) and the white-on-#ff3b00 'NEW' badge (3.57:1) must all reach at least 4.5:1.
- Touch targets of at least 44px for buttons, inputs, language pills, rail links and both phone controls (36px today).
- Input borders (1.29:1) and the meter track (1.54:1) must reach 3:1.
- Add lang attributes to the KZ and EN samples.

### D — 6.5

Must fix:

- The AI label next to the Tema-meter (component and phone) must reach at least 4.5:1 and at least 12px (today #888 at 3.54:1, 10px). This is the product's 'AI advises, a person decides' label.
- Remove the 390px overflow in the typography section (scrollWidth 441 at both 390 and 320).
- Tema-meter: show criterion labels in the phone too. Separate segments with a gap or pattern, or reach at least 3:1 at each boundary (green/red is 1.77:1, lime against white is 1.09:1). Make the marker position match the score (58% vs 78/100). Do not reuse the 'blocked/error' red for a criterion.
- Touch targets of at least 44px: buttons and phone actions (41px), preset buttons (25px), nav links (20px).
- Raise the mono and uppercase labels to at least 12px and keep caps to short labels (119 mono items are 10–11px today).
- Give the error input a visible focus indicator. Raise input borders to 3:1 (today 1.30:1).
- Hide the opacity-0 'СКОПИРОВАНО' spans from swatch button names (aria-hidden, plus a live region for the copy confirmation).
- Clearspace tag #999 (2.85:1) must reach at least 4.5:1. Add lang attributes to the KZ and EN samples.

## Fidelity to product rules (AI labelling and advice-vs-verdict, expected vs confirmed money, tamper-evident log wording, one human decision on mobile, no ranking of people or sorting by score, personal names, Tema-meter uncertainty)

I judged only fidelity to the product rules. I read all four HTML files as data and checked the screenshots; no browser was needed and none of the source files was changed. No direction passes cleanly.

**Problems shared by all four:**
- Every page calls the log 'неизменяемый' at least once: A 'Неизменяемая цепочка хэшей', B 'Неизменяемый лог', C hero 'НЕИЗМЕНЯЕМЫЙ ЖУРНАЛ', D twice.
- Every sample uses realistic Kazakh personal names: A '<sample personal name>'/'<sample personal name>', B '<sample personal name>' plus AI-generated face photos, C '<sample personal name>'/'<sample personal name>', D '<sample personal name>'/'<sample personal name>'.
- The Tema-meter is a bare number in every direction (78/100, 76%, 74%, 78/100). None shows confidence, a run range, a band or reasons, and none puts flags above the score.
- No direction hatches expected money or labels it as probability-weighted. All rely on a thin border or colour difference.
- No direction sums the two kinds of money, and none sorts a queue by score.
- Every mobile sample has one clear primary human action. B's single 'Принять решение' button is the cleanest.

**Ranking under this lens:**
1. C (6): the most complete AI labelling, including 'НЕ ЯВЛЯЕТСЯ РЕШЕНИЕМ', and money labelled by source ('ПРОГНОЗ' vs 'FINANCE'). It has one hero 'неизменяемый' and shows the author rating 4.8.
2. A (5): labels are complete and the meter is neutral. But it has a draggable 'Проверка шкалы' slider that edits the score, says 'Неизменяемая цепочка хэшей', and shows the author rating 4.8.
3. B (4): shortens the label to 'Совет ИИ: 76%' despite its own rule that the label must not be shortened. It promises 'авто-маршрутизацию', never says tamper-evident, separates money by text colour only, and puts a green '+4.9%' rating and photos next to the author.
4. D (3): the worst for advice-vs-verdict. The Tema-meter has a 38%-wide red '--status-blocked' segment and outcome presets ('Нужна доработка', 'Приоритет холдинга'), uses 'неизменяемый' twice, and has the faintest AI label (10px #888, 3.54:1).

Whichever direction is chosen needs the same fixes: tamper-evident wording, role labels instead of names, no person rating on the decision card, a neutral Tema-meter with band, confidence and run range, hatched and weighted expected money, and the catalogue AI strings from locales/*/messages/common.json.

### A — 5

Must fix:

- Replace 'Неизменяемая цепочка хэшей' with tamper-evident wording, e.g. 'Цепочка хэшей: любое изменение обнаруживается'.
- Remove the 'Проверка шкалы' range slider so the AI score cannot look editable.
- Add band text, confidence and the three-run range to the Tema-meter, put flags above the score, and show the top reasons.
- Remove '(рейтинг 4.8)' from the author line on the decision card.
- Replace '<sample personal name>' and '<sample personal name>' with role labels (Автор, Куратор).
- Hatch and outline expected money and label it as weighted; keep confirmed money solid, also on the phone.
- Use the catalogue Kazakh string 'ЖИ кеңесі. Шешімді адам қабылдайды.'.

### B — 4

Must fix:

- Replace 'Неизменяемый лог' with tamper-evident wording.
- Remove 'авто-маршрутизацию'; describe routing as 'ИИ предлагает маршрут — человек подтверждает'.
- Show the full AI label everywhere: replace 'Совет ИИ: 76%' and the bare 'Совет ИИ' audit actor.
- Drop the percent framing. Show band text, confidence and the run range, and put flags above the score. Reduce the score's visual dominance on the phone.
- Remove the '+4.9%' rating pill and the author photos from the decision card and the phone.
- Replace '<sample personal name>' with a role label.
- Make expected vs confirmed money distinct by more than colour (hatched/outlined vs solid, with icons on every instance) and label expected money as weighted. Give every amount a status, including the typography sample.

### C — 6

Must fix:

- Replace 'НЕИЗМЕНЯЕМЫЙ ЖУРНАЛ' in the hero with tamper-evident wording.
- Add band text, confidence and the three-run range, give the criteria pills their values, and put flags above the score.
- Remove 'РЕЙТИНГ 4.8' and '· 4.8' from the author line on the card and the phone.
- Replace '<sample personal name>' and '<sample personal name>' with role labels.
- Use the catalogue strings 'Совет ИИ. Решает человек.' and 'ЖИ кеңесі. Шешімді адам қабылдайды.'.
- Hatch and outline expected money and label it as weighted. Raise the phone money labels above 8px #999.
- State 'очередь — по сроку, не по оценке' in the desktop workspace spec.

### D — 3

Must fix:

- Remove the red and green segments and the --status-blocked colour from the Tema-meter. Use a neutral single-hue track with band text, confidence and the three-run range, and put flags above it.
- Delete the presets 'Нужна доработка' and 'Приоритет холдинга'. Use the configured band names, and never link the score to priority.
- Replace 'неизменяемого журнала' and 'НЕИЗМЕНЯЕМАЯ ИСТОРИЯ ДЕЙСТВИЙ' with tamper-evident wording.
- Raise the AI label to at least 4.5:1 and 12px or larger, and use the catalogue string 'Совет ИИ. Решает человек.'.
- Give confirmed money a colour not shared with status or meter colours. Hatch and outline expected money and label it as weighted.
- Replace '<sample personal name>' and '<sample personal name>' with role labels.

## Three-language readiness (Kazakh, Russian, English) and RTL readiness: font coverage of Kazakh Cyrillic and the tenge sign, whether fonts can be self-hosted, behaviour with 40% longer text, physical vs logical CSS, and how tenge amounts and dates are formatted

Fonts: of the four sans families, Inter (B, D) and Arimo (C) draw all 18 Kazakh letters plus ₸. Roboto (A) and Roboto Mono (D) have no ₸ glyph, in both the Google-served and the @fontsource 5.3.1 builds, so every tenge amount in A, and the ₸ in D's mono labels, falls back to a system font. Measured with CDP CSS.getPlatformFontsForNode and with width differences across fallbacks. document.fonts.check() returned true even for the missing glyph, so it proves nothing about coverage.

Self-hosting: all four load fonts from fonts.googleapis.com at run time. None of their families is in /home/user/integra/node_modules/@fontsource, which holds only Geologica, IBM Plex Sans and IBM Plex Mono, all already verified for coverage. @fontsource packages for Inter, Arimo, Roboto and Roboto Mono exist on npm at 5.3.1 under OFL-1.1.

Number formats: all four type amounts by hand with U+0020 spaces (0 non-breaking spaces, 0 Intl calls). With dir=rtl this turns '420 000 000 ₸' into '₸ 000 000 420', and amounts wrap on phones (D: 3 lines at 360px). Russian decimals and percentages do not follow Intl ru-KZ. Only html lang="ru" is set; B, C and D label Kazakh 'KZ'.

Layout: all four already overflow at 360px before any translation: A 396px, B 402px, C 608px, D 441px.

RTL: none uses logical properties. Physical properties: A 2, B 10, C 4, D 29; D also misplaces the Tema-meter marker in RTL.

Long text: B handles +40% best, because buttons are sized by padding. C is worst: uppercase body, 160 strings typed in capitals, 1.25–1.32× width cost, nowrap rail, fixed 30px buttons, line-heights below 1. A has the cleanest RTL profile, but cannot draw ₸ in its own typeface.

Ranking for this lens: B 7, A 5, D 4, C 3.

Scripts and results are in /tmp/claude-0/s/970316389334/scratchpad/judge/i18n-lens/. The main files are glyphs.js/glyphs.json, fscheck.js, stress.js/stress.json, metrics.js/metrics.json, bidi.js and marker.js, plus the screenshots *-phone-expanded.png and *-rtl-phone.png.

### A — 5

Must fix:

- Replace Roboto: it has no ₸ glyph, and @fontsource/roboto 5.3.1 has none either. Use a family with all 19 glyphs measured: the project's existing Geologica or IBM Plex Sans, or Inter or Arimo.
- Remove the fonts.googleapis.com links. Serve the fonts yourself with all four subsets (latin, latin-ext, cyrillic, cyrillic-ext) as docs/research/fonts-coverage.md requires.
- Replace the system monospace stack with a self-hosted mono font (IBM Plex Mono is already installed and covered).
- Produce all amounts, decimals, percentages and dates with Intl (ru-KZ/kk-KZ give U+00A0: '420 000 000 ₸'; en with narrowSymbol gives '₸420,000,000'). This stops amounts reversing in RTL and wrapping.
- Rename the language key 'kz' to 'kk' and set lang="kk"/"en"/"ru" on the sample element when switching.
- Replace fixed height:44px on .btn and the nav links with min-height, so wrapped text grows the box.
- Fix the 36px horizontal overflow at 360px.

### B — 7

Must fix:

- Serve the fonts yourself: add @fontsource/inter (5.3.1, OFL-1.1, with a DEPENDENCIES.md entry, four subsets and unicode-range), or switch to the already-installed IBM Plex Sans or Geologica. Remove the Google Fonts links.
- Format amounts, percentages and dates with Intl (U+00A0 separators; en narrowSymbol '₸5,000,000'). Apply nowrap to every amount, including .phone-money-val.
- Convert padding-left/border-left in .brand-meta, text-align:left/right, and the toast's right:24px to logical properties (padding-inline-start, border-inline-start, text-align:start/end, inset-inline-end).
- Add overflow-wrap:anywhere (or hyphens with a correct lang) so long Kazakh words fit in swatch and card labels.
- Set lang="kk" and lang="en" on the samples, and label the language KK or with its own name, not KZ.
- Raise the hero line-height so Ё/Й do not collide with Қ/Щ (4px overlap at 68/72).
- Fix the 42px overflow at 360px.

### C — 3

Must fix:

- Remove body{text-transform:uppercase}, write all source strings in sentence case, and keep capitals only as an opt-in style for short labels such as chips.
- Remove white-space:nowrap from .rail-link and make the rail wrap or scroll inside its container; fix the 248px overflow at 360px.
- Replace fixed heights on .btn (30px), .input (32px) and .phone-btn-primary (36px) with min-height, and remove fixed column widths.
- Set heading line-heights to at least about 1.15 (measured ink overlap 4–9px today).
- Serve Arimo (or the installed Geologica/IBM Plex) yourself with four subsets, remove Google Fonts, and use a self-hosted mono font for hashes.
- Format amounts and dates with Intl; set lang on the samples; label the language KK or Қазақша, not KZ.
- Convert padding-right, the corner radii and text-align left/right to logical properties.

### D — 4

Must fix:

- Replace Roboto Mono: it has no ₸ glyph, including the fontsource build. Use the installed IBM Plex Mono, whose coverage is already verified.
- Serve Inter yourself, or switch to the installed IBM Plex Sans or Geologica; remove the Google Fonts links.
- Convert all 29 physical properties to logical ones: border-inline-start for the money and lang-sample accents, inset-inline-start, padding-inline. Position the Tema-meter marker with inset-inline-start, or mirror it with the segments.
- Write mono and uppercase labels in sentence case in the source, drop the capitals and tracking for anything longer than a chip, and keep amounts out of mono labels.
- .btn: replace height:41px with min-height. .phone-frame: use max-width so it works at 360px. Replace fixed grid columns with minmax/auto.
- Format amounts and dates with Intl; set lang on the samples; label the language KK or Қазақша.
- Raise the H1/H2 line-height (6px and 4px ink overlap) and fix the 81px overflow at 360px.

## Fit for the audience and the brand job: top executive as decision-maker; curators and protocol office on desktop; external authors on phone; government-grade trust for an industrial holding. Covers mark distinctiveness and 16 px scaling, system coherence, desktop density, fit with the existing prototype (teal-black #0C2C3A + amber #F2B233, Geologica/IBM Plex, radius 16/12, 44 px targets), and cost in Tailwind 4 with self-hosted fonts.

I recommend direction D, re-skinned onto the tokens we already have. None of the four is ready to adopt as drawn. All four call the audit log 'неизменяемый' (immutable) at least once. All four load fonts from the Google CDN that we do not self-host. None draws a curator queue table, and none has a mark that is both ownable and readable at 16 px.

Why D: it is the only direction with honest contrast (3% of text characters fail AA, against 55 to 56% for A and B and 36% for C). Its square-edged, mono-for-evidence registry look signals 'protocol' rather than 'startup'. Its structure lines up with the existing prototype: the navy #173145 is close to ink #0C2C3A, and its mono IDs and hashes match our IBM Plex Mono usage. So the cost is a token remap, not a redesign.

Adoption plan:
1. Keep our @theme. Use amber #F2B233 in place of lime (7.79:1 on ink), Geologica and IBM Plex Sans in place of Inter, and IBM Plex Mono in place of Roboto Mono. These fonts are already self-hosted and cmap-tested, so this adds zero font cost.
2. Take D's rules: square or near-square corners (2 to 4 px instead of our 16 px), 1 px hairlines, crop-mark section frames, mono for every ID, hash and timestamp, and a navy or ink block for the dark band.
3. Fix D's three-mark problem by shipping one mark.

What to take from the others:
- From C: the audit-log table pattern (time UTC+5, actor and role, action, hash, status) and the 43 px row density for curator and office desktops, but in sentence case at 13 to 14 px. Also C's lesson that a solid, single-stroke mark survives 16 px (its ring keeps a 2.9 px stroke).
- From B: a custom-drawn letterform rather than a stock cube. A 'T' cut by B's ascending diagonal, read as the route from submission to decision, is the most ownable idea across the four. It must be redrawn so it does not spell 'TA' and is solid at 16 px. Also take B's money-rule panel: an expected row with a clock icon and a confirmed row with a check icon, never summed. Our hatched-vs-solid rule must stay.
- From A: the 44 px action heights and its phone card layout, which keeps the Tema-meter block separated from the two decision buttons, and the '78 / 100' score format.

Reject outright:
- A's glass and stone imagery.
- B's author portraits, its '+x% рейтинг' pill and the 'авто-маршрутизация' (auto-routing) copy.
- C's 96% uppercase text, its 30 px buttons and 8 to 10 px text, and the lime.
- D's four-colour Tema-meter bar and its verdict chips.

Measurement files: /tmp/claude-0/s/970316389334/scratchpad/judge/measure.js, measure2.js, contrast.js, m3.js, mkmarks.py, marks.html and marks-x2.png (all marks rendered at 16, 20, 24 and 32 px).

### A — 4

Must fix:

- Raise every text colour to at least 4.5:1. #999, #888 and #aaa are not allowed as text on #fff or #f7f7f7.
- Collapse the five near-white backgrounds into two tokens (canvas, surface) and add state tokens ok, warn, bad and neutral.
- Remove the glass and stone imagery and the hotlinked images.tryjuice.ai assets. Stage icons must be self-hosted vector icons that read at 16 px.
- Redraw the mark so it reads at 16 px: no interior strokes under 1.5 px at that size, and not a generic cube.
- Replace 'Неизменяемая цепочка' and 'защищённый журнал' with tamper-evident wording ('журнал с контролем целостности: любая правка обнаруживается').
- Keep the Geologica/IBM Plex fonts, which are already self-hosted and cmap-verified, instead of Roboto from the Google CDN.

### B — 3.5

Must fix:

- Remove author photos and avatars and the '+x% рейтинг' pill from topic cards. Show the role and company line instead.
- Show the Tema-meter as 'NN / 100' with a band and range, never as a percentage. Remove 'авто-маршрутизация' from all copy.
- Cut the radius tokens to two (control and card).
- Raise all text contrast to at least 4.5:1, including the grey second halves of headings and the on-dark greys.
- Replace 'Неизменяемый лог' with tamper-evident wording.
- Redraw the monogram so it does not spell 'TA'. Either a T alone or the full TEMA wordmark.
- Add a desktop table pattern with rows of 44 to 52 px. Cards on a dark stage are not a workspace.

### C — 3.5

Must fix:

- Use sentence case for all body copy, buttons and headings. Keep uppercase for at most short Latin labels.
- Minimum 12 px for any text and 14 px for actions. Buttons at least 44 px tall.
- Replace lime with an institutional signal colour (the existing amber #F2B233 on ink #0C2C3A gives 7.79:1).
- Make the AI label at least 12 px and at least 4.5:1 contrast. Keep it a filled chip so it stays more prominent than the score.
- Replace 'НЕИЗМЕНЯЕМЫЙ ЖУРНАЛ' with tamper-evident wording.
- Give the ring a distinctive feature (a break, a notch or a T counter) so the mark can be owned.
- Show the Tema-meter as 'NN / 100' with a band and range.

### D — 6.5

Must fix:

- Ship one mark only. Drop the line cube and the crosshair square. The favicon must be a solid single-weight shape with no detail under 1.5 px at 16 px.
- Replace the four-colour Tema-meter bar with the product's band track: a text label per band, a range from three runs, flags placed above the score. Remove the verdict-like chips ('Высокий потенциал', 'Приоритет холдинга').
- Make the AI label at least 12 px and at least 4.5:1, as a filled chip.
- Buttons at least 44 px. Raise 10 to 11 px labels to at least 12 px.
- Map onto the existing tokens: navy to ink-900 #0C2C3A, lime to amber #F2B233, Inter to Geologica (display) plus IBM Plex Sans, Roboto Mono to IBM Plex Mono. Collapse the 16 greys, hairlines and surfaces into the existing text, text-2, muted, line, line-soft, canvas and surface tokens, and add warn and neutral states.
- Replace both 'неизменяемый' phrases with tamper-evident wording.


## Co-brand round, 2026-12-12

The owner asked for a "Powered by" lockup with the parent brand of the holding, using its logo and
colour "a little". The owner supplied the logo. Per rule 6 the parent brand is not named here; the
logo files live in `docs/private/brand/` (git-ignored) and reach the app only through deployment
configuration.

Facts measured from the supplied logo: a single colour, navy #0A214F, on 100% of opaque pixels, plus
a white version. Contrast of the navy on white is 15.63:1; on the existing amber #F2B233 it is
8.33:1; against the existing ink #0C2C3A it is 1.07:1, so the navy can stand in for ink without a
second dark colour.

Juice generated three variants built on direction D (`reference_ids: gen_xg8bv_BIYRgTGw6bsv3TF2kf`),
with the logo as an image input. Measured with Playwright and Chromium on 2026-12-12:

| Shown to owner as | Generation | Text below WCAG AA | Text under 12 px | Page width at 390 px viewport | Page errors |
|---|---|---|---|---|---|
| A | `gen_-K2-3N2L731AU3c1e6MIJK0n` | 0 of 264 | 0 | 390 (no horizontal scroll) | 0 |
| B | `gen_y-5UT5als1W3xJY8Oh0PKowh` | 0 of 246 | 0 | 788 (scrolls) | 0 |
| C | `gen_qHmdlToN_tdKcG6Q5YyByCYx` | 0 of 204 | 0 | 485 (scrolls) | 0 |

None uses «неизменяемый»; all describe the log as protected from unnoticed changes. All keep
expected money hatched and labelled weighted, and confirmed money solid, in separate columns.

Recommended: A. Still to fix when it is built into the app, from the earlier judging of D:

- the four-colour Tema-meter bar and the verdict-like chip («Высокий потенциал») give way to the
  band track with text labels from versioned configuration;
- Google Fonts links in the mock-ups give way to the self-hosted fonts already in the app;
- the signal colour stays an owner decision: lime #F4FF3D from D, or the existing amber #F2B233.
