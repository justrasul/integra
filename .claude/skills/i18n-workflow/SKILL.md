---
name: i18n-workflow
description: Rules and workflow for user-facing text, message catalogs, locales, right-to-left layout, machine-translated locales and translation of user content. Use when adding or changing any text a user can see (web, bot, e-mail, digest, notification), adding a locale, touching files under messages/ or src/i18n, formatting numbers, dates or currencies, or fixing a layout that breaks in another language.
---

# Internationalisation workflow

Evidence: `docs/research/06-internationalisation.md`. Decision: `docs/adr/0009-i18n.md`.

## Invariants

1. **No hard-coded user-facing strings.** Web, bot, e-mail, digests and error messages all read from the
   message catalogs. The lint check fails the build otherwise.
2. **ICU MessageFormat 1** for plurals, select, numbers and dates. Never build a sentence by concatenation;
   never put a number next to a noun without a plural rule (Russian has four forms, Arabic six).
3. **English is the source catalog and the default locale.** EN, RU and KK are human-reviewed. Every other
   locale is machine-translated on request and labelled "machine-translated, unreviewed" in the interface.
4. **A new locale is a new directory in the locale registry**, with direction, formatting locale, status and
   messenger template code. No code change.
5. **Format on the server** with explicit formatting locales. Desktop Chrome ships almost no Kazakh formatting
   data, so browser-side `Intl` renders Kazakh dates and currency wrongly. Use `ru-KZ` conventions for the
   tenge sign in Russian and the explicit Kazakh patterns from the catalog for Kazakh.
6. **Logical layout only**: start/end utilities, never left/right. Set `dir` from the locale registry.
7. **Isolate direction of user content** (names, titles, amounts inside sentences) so mixed-script text does
   not reorder.
8. **User content is stored as original plus canonical English**; other languages are cached translations with
   engine, model version and timestamp, produced when a reader of that language first opens the item, and always
   shown with a "show original" toggle.
9. **Fonts are self-hosted** and must cover Kazakh letters Ә Ғ Қ Ң Ө Ұ Ү Һ І and the tenge sign ₸. Check coverage
   before adopting a font; several popular ones fail.

## Adding or changing a message

```
- [ ] 1. Add the key to the English catalog with a description for translators
- [ ] 2. Add reviewed Russian and Kazakh texts; mark review state in the sidecar file
  (write Russian texts in the information style of the `infostyle` skill, within its "Project overrides")
- [ ] 3. Run the i18n lint (missing keys, placeholder parity, ICU syntax, untranslated copies)
- [ ] 4. Check the screen in the pseudo-locale (text 40 % longer) and one right-to-left locale
- [ ] 5. If the message is sent outside the messenger's 24-hour window, add or update the template (whatsapp-cloud-api skill)
```

## Adding a locale

1. Run the catalog translation script for the locale; it preserves ICU placeholders, validates syntax and
   marks every entry unreviewed.
2. Register the locale (direction, formatting locale, status = unreviewed).
3. Take screenshots of the key screens; fix overflow.
4. A human reviewer promotes entries to reviewed; the banner disappears only when the whole locale is reviewed.

## Known traps

- The common pseudo-localisation package corrupts ICU syntax; use our own transformer that skips placeholders.
- Some component-library right-to-left conversions skip calendar, pagination and sidebar: test them.
- Kazakh Latin script has no approved alphabet or deadline; keep the design open (script is part of the locale tag) and do nothing more.
- Language detectors confuse Kazakh with Kyrgyz on short text; prefer the transcription engine's or the model's detection with the author's confirmation.
