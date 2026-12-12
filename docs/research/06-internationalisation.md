# 06 — Internationalisation (i18n) research

Status: primary-source research, all sources opened on **2026-12-12** ("checked 2026-12-12" applies to every URL below unless stated otherwise).
Claims that could not be confirmed against a primary source are labelled **UNVERIFIED**.

Local test environment used for the "local run" evidence:

- Node.js **v22.23.5** (ICU 78.3, CLDR 48.0, Unicode 17.0) — `node -p process.versions`.
- **Chrome for Testing 158.0.8127.88**, headless, Linux (`google-chrome --headless=new --dump-dom`).
- npm registry queried with `npm view <pkg> version license time.modified`.
- Throw-away scripts lived in the session scratch directory; nothing was installed into the project.

---

## 1. Library choice: next-intl vs FormatJS / Lingui / Paraglide / i18next-icu / typesafe-i18n

### Findings

Registry facts (npm, 2026-12-12):

| Package | Latest | Licence | Last publish | Notes |
|---|---|---|---|---|
| `next-intl` | 4.17.2 | MIT | 2026-12-10 | peer `next ^12…^16`, `react ^16.8…^19` |
| `use-intl` (core of next-intl) | 4.16.2 | MIT | 2026-12-10 | deps: `intl-messageformat ^11 \|\| ^12`, `@eloqnt/icu-minify`, `@formatjs/fast-memoize`, `@schummar/icu-type-parser` |
| `react-intl` | 12.2.3 | BSD-3-Clause | 2026-12-01 | |
| `@formatjs/intl` | 6.2.1 | MIT | 2026-11-23 | |
| `intl-messageformat` | 12.2.1 | BSD-3-Clause | 2026-11-23 | |
| `@formatjs/cli` | 6.23.3 | MIT | 2026-12-08 | |
| `eslint-plugin-formatjs` | 8.5.0 | MIT | 2026-12-01 | |
| `@lingui/core` / `@lingui/cli` | 6.13.0 | MIT | 2026-12-11 | |
| `@inlang/paraglide-js` | 3.5.1 | MIT | 2026-12-09 | npm `repository` now points to a different GitHub org than the original creator; README: "Maintained by General Translation. Created by inlang." |
| `i18next` / `i18next-icu` / `react-i18next` | 27.2.12 / 2.7.1 / 18.0.3 | MIT | 2026-12-11 / 2026-11-19 / 2026-11-19 | |
| `typesafe-i18n` | 5.27.1 | MIT | 2026-02-11 | maintenance status UNVERIFIED |
| `next` | 16.5.1 | MIT | 2026-12-12 | |

**next-intl 4.x** (current major = 4; 4.0 introduced strictly-typed locales and ICU arguments, session-cookie/GDPR change):

- **App Router / RSC**: first-class. `i18n/request.ts` exports `getRequestConfig` (request-scoped config for Server Components); `useTranslations` in sync components, `getTranslations` in async ones; `NextIntlClientProvider` in the root layout passes `locale`, `messages`, `now`, `timeZone`, `formats` to Client Components (can pass a subset via `pick`, or `messages={null}`). Next.js 16 renamed `middleware.ts` → `proxy.ts`; next-intl docs use `src/proxy.ts`.
- **Locale without URL prefixes**: explicitly supported ("If your app doesn't require unique pathnames per locale, you can provide a locale to next-intl based on user preferences or other application logic"). Docs example reads a cookie in `getRequestConfig` (`(await cookies()).get('locale')?.value || 'en'`); any async source works (user record). No middleware/proxy is needed in this mode (docs: if locales come from user settings "you can consider not using locale-based routing in the first place"). With routing, `localePrefix` is `'always'` (default) / `'as-needed'` / `'never'`; cookie `NEXT_LOCALE` is a session cookie by default since v4.
- **ICU MessageFormat 1**: interpolation, `plural` (incl. `=0` exact, `zero/one/two/few/many/other`, `#`), `selectordinal`, `select`, quote-escaping, rich text (`t.rich`), string markup (`t.markup`), raw (`t.raw`). Number skeletons work (local run: `{amount, number, ::currency/KZT}` → `1 234 567,50 ₸` for `kk`). Argument names must be alphanumeric/underscore. No mention of MessageFormat 2 anywhere in the docs pages read.
- **Type safety**: one global `AppConfig` augmentation — `Locale`, `Messages` (key autocompletion + unknown-key errors), typed ICU arguments (needs `createMessagesDeclaration` → generated `messages/en.d.json.ts`), `Formats`. Docs caveat: type checks do not find unused messages or translation problems; measurable `tsc` cost (2.20 s → 2.82 s on 340 messages).
- **Message loading**: `messages: (await import(`../../messages/${locale}.json`)).default`, or "any async function": remote source, splitting across files, merging default-locale messages as fallback (recommended in docs). `onError` + `getMessageFallback` handle missing keys (default renders `namespace.key`; `IntlErrorCode.MISSING_MESSAGE`).
- **Outside React** (bot messages, e-mails, digests): `import {createTranslator, createFormatter} from 'use-intl/core'` — "the same function that is returned by `useTranslations`", config passed directly, no provider. Inside Next.js server code without a component: `getTranslations({locale, namespace})` (Server Actions, Route Handlers, metadata; explicit locale allowed).
  - **Local run (Node 22)**: `createTranslator({locale, messages, namespace})` produced correct plural selection for `en`, `ru` (1 счёт / 2 счёта / 5 счетов / 21 счёт), `kk` (one/other), `ar` (zero/one/two/few/many), `selectordinal` for `kk` (`6-шы`, `1-ші`), `t.markup`, currency skeletons, `onError` code `MISSING_MESSAGE` + custom fallback. `createFormatter({locale:'kk-KZ', timeZone:'Asia/Almaty'})` → `1 234 567,50 ₸`, `2026 ж. 12 жел., 14:05`, `2 күн бұрын`.
- **Newer, less stable parts** (from release notes 4.15–4.17 and plugin docs): `experimental.extract` + `useExtracted` (inline messages, auto-generated keys, JSON/PO/custom codecs), `experimental.messages.precompile` (build-time compile; `t.raw` unsupported; runtime-fetched messages must be compiled manually with `@eloqnt/icu-minify/compile`), tooling moved into `@eloqnt/*` packages (`@eloqnt/cli` 0.9.1, MIT on npm). All flagged experimental — not needed for our case.
- **Maintenance**: 4.4k stars, 38 open issues, 10 releases between 2026-11-19 and 2026-12-10; MIT; listed first among libraries in the official Next.js i18n guide's resources. `next-intl` itself pulls native/build deps (`@swc/core`, `@parcel/watcher`) — irrelevant for workers if they import only `use-intl`.

**Alternatives**

- **FormatJS** (`@formatjs/intl` `createIntl` + `createIntlCache`; `react-intl`): the reference ICU MF1 implementation (next-intl's `use-intl` depends on `intl-messageformat`). Strengths: extraction-first workflow (`formatjs extract/compile/compile-folder/verify`), AST precompilation, built-in TMS formatters (`simple`, `crowdin`, `lokalise`, `smartling`, `transifex`), built-in pseudo-locales, the richest ESLint plugin. Weaker fit: no Next.js-specific request config / RSC helpers in core (a separate "Next.js App Router + RSC" guide exists; details UNVERIFIED), default-message-in-code + hashed IDs model is heavier than key-based catalogs.
- **Lingui 6**: ICU MF1 (plural/select/selectOrdinal), PO catalogs by default (translator comments, origins, obsolete flag), built-in `pseudoLocale`, RSC supported but with more boilerplate (`setI18n` in every page/layout, SWC plugin, `app/[lang]` routing; docs: locale change needs redirect to a new URL). Requires `extract`/`compile` and a `locales` list in config → not "drop a catalog".
- **Paraglide JS 3**: compiler that emits tree-shakable message functions; default message format is the inlang format (ICU MF1 only via plugin; MF2 not mentioned); README lists Vite/SvelteKit/TanStack/etc., not Next.js App Router; a new locale needs recompilation; repo ownership recently changed. Poor fit for runtime-loaded catalogs and for server-side workers sharing JSON catalogs.
- **i18next + i18next-icu**: i18next-icu uses `intl-messageformat`; with it i18next's own plurals/context/nesting do not apply to ICU keys; no RSC-specific integration in core. Viable but adds a layer over the same formatter.
- **typesafe-i18n**: own `{name|formatter}` syntax (not ICU) → fails the ICU requirement.

**Recommendation**: **next-intl 4 (no i18n routing) in the web app + `use-intl/core` in a shared `i18n` package for all server-side producers**, same JSON/ICU catalogs. **Alternative**: FormatJS stack (`@formatjs/intl` on servers, `react-intl` in client components, FormatJS CLI) — migration cost is low because both consume ICU MF1 strings and share `intl-messageformat`.

### Sources

- npm registry (`npm view …`), local run 2026-12-12.
- https://next-intl.dev/docs/getting-started/app-router
- https://next-intl.dev/docs/environments/core-library
- https://next-intl.dev/docs/usage/translations
- https://next-intl.dev/docs/usage/configuration
- https://next-intl.dev/docs/usage/plugin
- https://next-intl.dev/docs/usage/extraction
- https://next-intl.dev/docs/workflows/typescript
- https://next-intl.dev/docs/workflows/messages
- https://next-intl.dev/docs/routing/setup , https://next-intl.dev/docs/routing/configuration
- https://next-intl.dev/docs/environments/actions-metadata-route-handlers
- https://next-intl.dev/docs/environments/runtime-requirements
- https://next-intl.dev/blog/next-intl-4-0
- https://github.com/amannn/next-intl , https://github.com/amannn/next-intl/releases
- https://nextjs.org/docs/app/guides/internationalization (lastUpdated 2026-10-30)
- https://formatjs.github.io/docs/intl/ , https://formatjs.github.io/docs/react-intl/ , https://formatjs.github.io/docs/tooling/cli/
- https://lingui.dev/tutorials/react-rsc , https://lingui.dev/guides/message-format , https://lingui.dev/ref/catalog-formats , https://lingui.dev/guides/pseudolocalization
- https://github.com/opral/paraglide-js (resolves to the new maintainer org)
- https://github.com/i18next/i18next-icu , https://github.com/codingcommons/typesafe-i18n

### Impact on design

- One `packages/i18n` module exports `getTranslator(locale, namespace)` / `getFormatter(locale)` built on `use-intl/core`; the Next.js app wires the same loader into `getRequestConfig`. Bot, e-mail, digest and LLM-prompt code import only that package.
- Locale resolution order in `getRequestConfig`: authenticated user's stored preference → `locale` cookie (pre-login) → `Accept-Language` (via `@formatjs/intl-localematcher` 0.10.4 + `negotiator` 1.1.0, as in the Next.js guide) → default. No `[locale]` segment, no proxy.
- "Drop-in locale" conflicts with two next-intl conveniences: (a) strict `Locale` union typing — keep `Locale = string` validated at runtime against a registry; (b) `import()`-based loading is resolved at build time — use a runtime loader (filesystem/object store with cache) so a new catalog needs no rebuild. Type `Messages` from the English catalog only.
- Do not enable `experimental.extract` / `precompile` initially (runtime-loaded catalogs bypass the loader anyway).
- Per-key fallback: merge `en` messages under the active locale (docs pattern) and report `MISSING_MESSAGE` via `onError` to logs/metrics rather than throwing.

---

## 2. ICU MessageFormat 1 vs MessageFormat 2

### Findings

- **Spec status**: MessageFormat 2.0 moved from Final Candidate to **Stable in CLDR 47** (March 2025). Current text is UTS #35 Part 9, **CLDR 49, dated 2026-10-21**, self-described as "a stable document"; it "is the successor to ICU MessageFormat". Renamed "Unicode MessageFormat" in LDML 48.
- **Function stability** (CLDR release notes + spec text): `:offset` (ex-`:math`) Stable in 48; `:percent` added as Draft in 48; `:currency` and `:percent` Stable from 48.2; `:unit`, `:date`, `:time`, `:datetime` still **Draft** in the CLDR 49 text. `:string`, `:number`, `:integer` reported stable since 47 (seen in search summary of the CLDR 47 notes; marker not seen in the spec excerpt read — treat as lightly verified). `u:locale` option dropped in 49.
- **Bidi**: MF2 has a default bidi strategy that "uses isolating Unicode control characters around placeholder's formatted values". Local run confirms the difference: `messageformat` 4.1.0 output `"3 счёта для ⁨אבי⁩"`; `use-intl` (MF1) output contains **no** isolates.
- **JS support**: `Intl.MessageFormat` is **TC39 Stage 1** (spec text "Stage 1 Draft / May 12, 2025"; last listed presentation "2024 February: Stage 1 update"). `typeof Intl.MessageFormat === 'undefined'` in Node 22.23.5 and Chrome 158 (local run). Polyfill/reference implementation: npm `messageformat` **4.1.0** (Apache-2.0, published 2026-10-12), "current as of the LDML 48.2 (March 2026) version"; companion `@messageformat/icu-messageformat-1` converts MF1 messages into the MF2 data model.
- **ICU**: ICU 78 — C++ MF2 at CLDR 47 level, technology preview; Java core API "draft". ICU 79.1 (2026-10-22) — C++/Java updated to CLDR 49, "Some of the API remains in technology preview".
- **Ecosystem**: none of the library docs read (next-intl, FormatJS intl/CLI/linter, Lingui, Paraglide README) mention MF2. Weblate's ICU check targets MF1; MF2 support in TMSs UNVERIFIED.

### Sources

- https://blog.unicode.org/2025/03/unicode-cldr-47-release-messageformat-2.html
- https://www.unicode.org/reports/tr35/tr35-messageFormat.html (CLDR 49, tr35-79)
- https://cldr.unicode.org/downloads/cldr-48 , https://cldr.unicode.org/downloads/cldr-49
- https://tc39.es/proposal-intl-messageformat/ , https://github.com/tc39/proposal-intl-messageformat
- https://github.com/messageformat/messageformat/tree/main/mf2/messageformat ; npm `messageformat`
- https://blog.unicode.org/2025/10/icu-78-released.html , https://icu.unicode.org/ (search-result summaries; full ICU 79 notes not opened)
- Local run (Node 22.23.5; Chrome 158).

### Impact on design

- **Stay on ICU MF1 now.** The runtime, lint, type and TMS tooling we rely on is MF1-only; date/time functions in MF2 are still Draft; the browser API is Stage 1.
- Keep catalogs **MF2-migratable**: no `offset`, at most one selector per message where possible, complete sentences per branch, named global formats or pre-formatted values instead of ad-hoc date/number argument styles, validation through a real parser. A later conversion can go through `@messageformat/icu-messageformat-1`.
- Because MF1 does not isolate placeholders, our translator wrapper must add bidi isolation itself (§4).

---

## 3. CLDR data, plural rules, Kazakh locales, tenge, Kazakh Latin

### Findings

**Versions**: latest CLDR release is **49 (2026-10-22, Unicode 18)**; previous 48 (2025-10-29), 48.1 (2026-01-08), 48.2 (2026-03-17). Node 22.23.5 ships CLDR 48.0.

**Plural rules** (CLDR 49 `plurals.xml` / `ordinals.xml`, identical in the Node run):

| Locale | Cardinal categories | Ordinal categories |
|---|---|---|
| `en` | one (`i = 1 and v = 0`), other | one, two, few, other |
| `ru` | one (`v=0 and i%10=1 and i%100!=11`), few (`i%10=2..4 and i%100!=12..14`), many (`i%10=0 or 5..9 or i%100=11..14`), other (fractions, e.g. 1.5) | other |
| `kk` | one (`n = 1`), other | **many** (`n%10=6 or n%10=9 or n%10=0 and n!=0`), other |
| `ar` | zero (0), one (1), two (2), few (`n%100=3..10`), many (`n%100=11..99`), other (100–102, …) | other |
| `he` | one, two, other | other |
| `fa` | one (`i = 0 or n = 1`), other | other |

Node samples: `ru` 0→many, 1→one, 2→few, 5→many, 21→one, 1.5→other; `ar` 0→zero, 3→few, 11→many, 100→other; `kk` ordinal 6/9/10/20→many (suffix `-шы`), else other (`-ші`).

**Locale existence in CLDR 49** (`common/main/*.xml`, HTTP status on the release-49 tag): `kk`, `kk_KZ`, `kk_Cyrl`, `kk_Cyrl_KZ`, `kk_Arab`, `kk_Arab_CN`, `ru_KZ` → 200. **`en_KZ` → 404. `kk_Latn`, `kk_Latn_KZ` → 404** (also absent from `seed/`). `supplementalData.xml`: `<language type="kk" scripts="Cyrl Arab"/>`. `likelySubtags`: `kk → kk_Cyrl_KZ`, `kk_CN → kk_Arab_CN`, `kk_Arab → kk_Arab_CN`. `kk_Arab` was raised to Modern coverage in CLDR 48. A romanisation transform `Kazakh-Latin-BGN` exists in `common/transforms` (BGN romanisation, not the national Latin alphabet).

**Tenge**: `kk.xml` KZT `<symbol>₸</symbol>` (U+20B8); `ru_KZ.xml` consists of exactly one override, KZT symbol `₸`; `en.xml` KZT symbol is `KZT`; plain `ru` inherits `KZT`. KZT has 2 fraction digits by default.

**Node 22.23.5 `Intl` (local run)** — `resolvedOptions().locale` in brackets:

| Requested | KZT currency | Date (full + time, Asia/Almaty) |
|---|---|---|
| `kk-KZ` [kk-KZ] | `1 234 567,89 ₸` | `2026 ж. 12 желтоқсан, сенбі, 14:05`; short `12.12.26` |
| `ru-KZ` [ru-KZ] | `1 234 567,89 ₸` | `суббота, 12 декабря 2026 г. в 14:05`; short `12.12.2026` |
| `ru` [ru] | `1 234 567,89 KZT` | — |
| `en-KZ` [**en**] | `KZT 1,234,567.89` (`narrowSymbol` → `₸1,234,567.89`) | `Saturday, December 12, 2026 at 2:05 PM`; short `12/12/26` (US patterns) |
| `en-GB` | `KZT 1,234,567.89` / narrow `₸…` | `12 Dec 2026, 14:05` |
| `kk-Latn` [**kk**] | Cyrillic `kk` data | Cyrillic month names |
| `kk-Arab` [kk-Arab] | `₸ 1,234,567.89` | Arabic-script Kazakh, `direction: rtl` |
| `ar` [ar] | `‏1,234,567.89 KZT` (leading U+200F, Latin digits) | `ar-EG`/`ar-SA` use Arabic-Indic digits |
| `fa` [fa] | Persian digits | Persian calendar by default (`۱۴۰۵ آذر ۲۱`) |

Other observations: `Asia/Almaty` resolves to GMT+05:00; `kk-KZ` week starts Monday; `Intl.supportedLocalesOf` is not a reliable existence test (returns `en-KZ`, `kk-Latn` because of fallback) — compare `resolvedOptions().locale` instead; Node 22 exposes `Intl.Locale.prototype.textInfo` (accessor) but **not** `getTextInfo()`, Chrome 158 exposes `getTextInfo()` only (MDN: method is Baseline "newly available" 2026).

**Chrome (desktop) lacks Kazakh formatting data** — local run, Chrome for Testing 158: `new Intl.NumberFormat('kk-KZ',{style:'currency',currency:'KZT'})` → `KZT 1,234,567.89`; date → `2026 M12 12 14:05`; `RelativeTimeFormat('kk')` → `yesterday`; `DisplayNames('kk')` returns codes; `Intl.Collator.supportedLocalesOf(['kk'])` → empty. `PluralRules('kk')` works (one/other; ordinal many/other). `ru-KZ` is complete (`1 234 567,89 ₸`). Root cause confirmed in Chromium's ICU build filter `filters/common.json`: `kk` is in the list "Languages that are Accept Languages, but not UI Languages" under "Keep only the minimum locale data for non-UI languages" (rules keep only `%%ALIAS`, `%%Parent`, `LocaleScript`, `layout`, `Version`). The same applies to `uz`, `az`, `ky`, `ka`, `mn` in that run. Behaviour of Chrome on Android, Safari/iOS and Firefox: **UNVERIFIED** (Android has its own filter file; not analysed).
Remedy available: `@formatjs/intl-numberformat` 10.2.1, `@formatjs/intl-datetimeformat` 8.2.3, `@formatjs/intl-relativetimeformat` 13.0.6 (MIT) ship `locale-data/kk`, `kk-Arab`, `ru-KZ` and a `polyfill-force` entry (needed because `supportedLocalesOf('kk')` claims support).

**Kazakh Latin transition (brief)**: at a government briefing in Astana on 2026-09-08 the deputy chair of the Language Policy Committee (Ministry of Science and Higher Education) stated that work on the Latin-based alphabet and orthography rules continues, **no deadline exists for approval or transition**, and that using Latin script in its various versions before approval in legal acts is unfounded; funds allocated for the transition have been returned to the budget since 2020. The original plan (2017 decree / 2018 plan) targeted 2025 and was not met. The official eGov article on the Latin alphabet exists (search snippet: last modified 20.11.2025) but could not be machine-read → the primary government text is **UNVERIFIED**; the statement above rests on same-day press reports of the briefing.

### Sources

- https://cldr.unicode.org/index/downloads , https://cldr.unicode.org/downloads/cldr-48 , https://cldr.unicode.org/downloads/cldr-49
- https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html
- https://raw.githubusercontent.com/unicode-org/cldr/release-49/common/supplemental/plurals.xml , …/ordinals.xml , …/likelySubtags.xml , …/supplementalData.xml
- https://raw.githubusercontent.com/unicode-org/cldr/release-49/common/main/kk.xml , …/ru_KZ.xml , …/en.xml , …/ru.xml , …/kk_Arab.xml (and 404 for …/en_KZ.xml , …/kk_Latn.xml)
- https://chromium.googlesource.com/chromium/deps/icu/+/refs/heads/main/filters/common.json
- https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Locale/getTextInfo
- https://docs.rferl.org/kk-kz/2026/09/08/pdf/33850261/89acc171a55343dbb090fd2a9896d87f.pdf (Kazakh-language report of the 2026-09-08 briefing)
- https://bizmedia.kz/2026-09-08-v-kazahstane-poka-net-srokov-perehoda-na-latiniczu/md/
- https://egov.kz/cms/en/articles/Alfavit-kazahskogo-yazyka-na-latinice (not machine-readable)
- Local runs: Node 22.23.5; Chrome for Testing 158; npm `@formatjs/intl-*` package contents.

### Impact on design

- **Separate "message locale" from "format locale"** in the locale registry: `kk → kk-KZ`, `ru → ru-KZ` (plain `ru` prints "KZT"), `en → en-GB` patterns plus `currencyDisplay: 'narrowSymbol'` (there is no `en-KZ`; default `en` gives US dates, 12-hour time and "KZT 1,234.50"). Always pass an explicit `timeZone`.
- Define named global formats (money with/without tiyn, short date, date-time) once; KZT defaults to 2 fraction digits — decide per screen whether to show tiyn.
- **Format numbers/dates on the server** (Server Components, `use-intl/core` in workers) and ship strings; any client-side `Intl` call for `kk` in desktop Chrome silently degrades and causes hydration mismatches. If client-side formatting is unavoidable (live charts, inputs), force-load the FormatJS polyfills for `kk`.
- Catalog lint must require exactly the CLDR categories per locale: `ru` one/few/many/other, `kk` one/other, `ar` all six, plus `kk` ordinal many/other.
- `kk-Latn`: reserve the BCP 47 tag and a registry entry now, but (a) no approved alphabet exists, (b) CLDR/ICU have no `kk-Latn` data — `Intl` falls back to Cyrillic `kk`, so dates need own patterns or transliteration, (c) do not ship Latin-script Kazakh until the alphabet is legally approved. `kk-Arab` exists and is RTL — the design should not assume "Kazakh ⇒ LTR".
- Direction lookup: registry field `dir`, with a helper that tries `getTextInfo()` then `textInfo` (runtime differences).

---

## 4. Right-to-left support

### Findings

- **HTML/CSS**: MDN — set `dir` on the root element (`<html dir="rtl" lang="ar">`), prefer the attribute over CSS `direction`; `dir="auto"` uses the first strong character and should be used for data of unknown direction; `<bdi>` behaves as `dir="auto"` by default.
- **Bidi isolation** (W3C): "tightly wrap every opposite-direction phrase in markup that sets its base direction"; for run-time inserted text use `dir="auto"` on an existing wrapper or `<bdi>`; numbers following an opposite-direction phrase suffer "spillover" unless the phrase is isolated; where markup is impossible (attribute values, `title`, plain text) use RLI U+2067 / LRI U+2066 / FSI U+2068 … PDI U+2069; avoid RLE/LRE; `bdo` only for overrides.
- **Intl output in RTL locales** already embeds marks: `ar` currency string starts with U+200F; `fa` with U+200E (local run) — do not strip or concatenate around them.
- **Tailwind CSS**: current **4.3.5**. Logical utilities documented in v4.3 docs: `ms-*`/`me-*` (`margin-inline-start/end`), `ps-*`/`pe-*`, block-axis `mbs-*`/`mbe-*`/`pbs-*`/`pbe-*`, and **`inset-s-*`/`inset-e-*`/`inset-bs-*`/`inset-be-*`**. v4.3 blog (2026-05-08): "The existing `start-*` and `end-*` utilities are still available, but they're now deprecated in favor of `inset-s-*` and `inset-e-*`". Variants: `rtl:` = `&:where(:dir(rtl), [dir="rtl"], [dir="rtl"] *)`, `ltr:` analogous.
- **Radix UI**: `import { Direction } from "radix-ui"` (unified package 1.8.4; `@radix-ui/react-direction` 1.2.2); `<Direction.Provider dir="rtl">` "Enables all primitives to inherit global reading direction".
- **shadcn/ui** (CLI `shadcn` 4.24.1): first-class RTL since the **January 2026** changelog. `"rtl": true` in `components.json` makes the CLI convert physical classes to logical ones at install (`ml-4`→`ms-4`, `text-left`→`text-start`, `left-*`→`start-*`, `slide-in-from-left`→`slide-in-from-start`), add `rtl:rotate-180` to supported directional icons; `shadcn create --rtl` / `init --rtl`; `shadcn migrate rtl [path]` for existing components; `shadcn add direction` gives a `DirectionProvider`. Limits stated in docs: automatic transformation only for projects on the newer styles (`base-nova`, `radix-nova`); **Calendar, Pagination, Sidebar are not migrated** (manual sections); a `tw-animate-css` issue breaks logical slide utilities → pass `dir` to portal content (`PopoverContent`, `TooltipContent`) for now; fonts: Noto recommended for RTL. Third-party note (not primary): repeated `migrate rtl` runs are not fully idempotent.
- **Next.js**: official guide shows `<html lang={…}>` from the root layout; nothing on `dir` — we set it ourselves.
- **Icons/mirroring**: Mozilla RTL guidelines — mirror icons implying direction or motion (back/forward, progress bars), text-direction icons, collapsed twisties; do **not** mirror text, numbers, symmetric icons, checkmarks, media-player controls, product logos. Microsoft: fast-forward/rewind keep orientation in RTL. Material Design and Apple HIG pages could not be machine-read (UNVERIFIED from those sources).
- **Charts**: Recharts 3.11.3 documents only `reversed` (reverse tick order) and `orientation` on axes; no RTL mode is documented. Whether time-series should be mirrored for Arabic/Hebrew/Persian users is not answered by any source read — **open design question**.
- **Testing**: Mozilla recommends a "bidi" pseudo-locale and testing `dir="auto"` elements with opposite-direction text.

### Sources

- https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/dir
- https://www.w3.org/International/articles/inline-bidi-markup/
- https://tailwindcss.com/docs/margin , https://tailwindcss.com/docs/padding , https://tailwindcss.com/docs/top-right-bottom-left , https://tailwindcss.com/docs/hover-focus-and-other-states , https://tailwindcss.com/blog/tailwindcss-v4-3
- https://www.radix-ui.com/primitives/docs/utilities/direction-provider
- https://ui.shadcn.com/docs/changelog/2026-01-rtl , https://ui.shadcn.com/docs/rtl , https://ui.shadcn.com/docs/rtl/next
- https://source.firefox.dev/docs/code-quality/coding-style/rtl_guidelines.html
- https://learn.microsoft.com/en-us/globalization/fonts-layout/mirroring
- https://recharts.github.io/en-US/api/XAxis/
- Local run (Intl output code points).

### Impact on design

- Root layout: `<html lang={locale} dir={registry.dir}>` + shadcn/Radix `DirectionProvider`; no per-component direction logic.
- Styling rule: **logical utilities only** (`ms/me/ps/pe`, `inset-s/e`, `text-start/end`, `rounded-s/e`, `border-s/e`); use the new `inset-s-*` names, not the deprecated `start-*`. Enforce with a lint rule banning `ml-|mr-|pl-|pr-|left-|right-|text-left|text-right` in class strings. Start the project with `shadcn create --rtl` on a supported style; budget manual RTL work for Calendar, Pagination, Sidebar.
- Bidi policy in the translator wrapper:
  - React: every interpolated *user/content* value (names, titles, comments, file names) is rendered inside `<bdi>`; user-generated blocks get `dir="auto"`.
  - Plain-text channels (WhatsApp, push, e-mail subject, CSV): wrap such values in FSI…PDI (U+2068…U+2069).
  - Amounts, IDs, phone numbers, dates: isolated LTR runs (`<bdi dir="ltr">` / LRI…PDI); never build "number + currency" by concatenation — use `Intl` output as a unit.
- Icons: a small allowlist of directional icons gets `rtl:rotate-180`; media controls, checkmarks, logos, clocks never mirror.
- Charts: default to keeping chart internals LTR inside a `dir="ltr"` container with localised labels/tooltips until a native RTL reviewer decides otherwise (see open questions).

---

## 5. Fonts

### Findings

Glyph coverage was **measured**, not assumed: fontsource packages (v5.3.x, built from the Google Fonts distributions, i.e. the same files `next/font/google` downloads) were parsed with `fontkit`; union of all weight-400 subset files per family. Test sets: Kazakh Cyrillic `Ә Ғ Қ Ң Ө Ұ Ү Һ І` (both cases), Russian alphabet, Kazakh Latin 2021 letters (`Ä Ğ Ñ Ö Ü Ū Ş İ ı`, plus acute forms incl. `Ǵ`), currency `₸ ₽ € $ №`, Arabic, Persian, Hebrew.

| Family (all OFL-1.1) | Kazakh Cyrillic | ₸ | Kazakh Latin 2021 | Arabic / Persian | Hebrew |
|---|---|---|---|---|---|
| **Inter** | ok | ok | ok | — | — |
| **Noto Sans** | ok | ok | ok | — | — |
| Noto Sans Mono | ok | ok | ok | — | — |
| IBM Plex Sans | ok | ok | ok except `Ǵ` | — | — |
| Golos Text | ok | ok | ok except `Ǵ` | — | — |
| Onest | ok | ok | ok except `Ǵ` | — | — |
| Montserrat | ok | ok | ok | — | — |
| Rubik | ok | ok | ok except `Ǵ` | **ok / ok** | **ok** |
| Roboto | ok | **missing** | ok except `Ǵ` | — | — |
| Open Sans | ok | **missing (also ₽)** | ok except `Ǵ` | — | ok |
| PT Sans | ok | **missing** | ok | — | — |
| Geist (shadcn default) | ok | **missing** | ok except `Ǵ` | — | — |
| **Manrope** | **missing `Ә Ғ Қ Ң Ұ`** | missing | — | — | — |
| JetBrains Mono | **missing `Ә Ғ Қ Ң Ұ Һ`** | missing | ok | — | — |
| Noto Sans Arabic | — | — | — | ok / ok | — |
| IBM Plex Sans Arabic, Vazirmatn | — | — | — | ok / ok | — |
| Noto Sans Hebrew | — | — | — | — | ok |

(`Ǵ` belongs to the superseded 2018 acute-based alphabet; listed for completeness.)

**Subset placement matters** (Inter, Google subsetting): `cyrillic` holds only `Ұ І`; **`cyrillic-ext` (U+0460–052F) holds `Ә Ғ Қ Ң Ө Ү Һ`**; **`latin-ext` (U+20AD–20C0) holds `₸` and `₽`**.

**`next/font`**: "CSS and font files are downloaded at build time and self-hosted with the rest of your static assets. No requests are sent to Google by the browser." `subsets` controls which subsets are *preloaded*. `next/font/local` takes local `woff2` files (no network at build time either).

### Sources

- Local run: `@fontsource/*` 5.3.1/5.3.2 packages (licence field `OFL-1.1`; Inter metadata: source `github.com/google/fonts`, version v20, lastModified 2025-09-10) parsed with `fontkit`.
- https://nextjs.org/docs/app/getting-started/fonts , https://nextjs.org/docs/app/api-reference/components/font (lastUpdated 2026-11-23)
- https://ui.shadcn.com/docs/rtl/next (Noto Sans Arabic / Noto Sans Hebrew recommendation)

### Impact on design

- UI font stack: **Inter** (or Noto Sans) for Latin + Cyrillic + Kazakh; **Noto Sans Arabic** and **Noto Sans Hebrew** as script fallbacks loaded only for RTL locales; **Noto Sans Mono** for monospace. Do not use Manrope, JetBrains Mono (Kazakh gaps) or Geist/Roboto/Open Sans/PT Sans as shipped by Google Fonts (no ₸). Rubik is the single-family option covering all five scripts.
- Load subsets `latin`, `latin-ext`, `cyrillic`, `cyrillic-ext` — omitting either `-ext` subset breaks Kazakh text or the tenge sign.
- For data-localisation and reproducible/offline CI builds, **vendor the `woff2` files and use `next/font/local`** (zero requests to Google at build time and run time); precache the font files in the service worker for the offline PWA.
- A locale registry entry may name an extra font family, so a new script can be added with a font file + catalog (this is the one place where "catalog only" is not enough).

---

## 6. Quality tooling: lint, pseudo-localisation, screenshots

### Findings

**Hard-coded strings**

- `eslint-plugin-formatjs` 8.5.0 (MIT): `no-literal-string-in-jsx` ("prevents untranslated strings in JSX"; also checks attributes such as `aria-label`, `alt`, `placeholder`, `title`, configurable `props.include/exclude`) and `no-literal-string-in-object` (e.g. `label` properties). Docs examples treat a custom translate function as valid, so it is usable without react-intl. Other message rules (`enforce-plural-rules`, `no-offset`, `no-complex-selectors`, `no-invalid-icu`, `no-multiple-plurals`, `no-literal-number-symbol`, …) analyse `defaultMessage` in code, i.e. they target FormatJS-style descriptors, not JSON catalogs.
- `eslint-plugin-i18next` 6.1.5 (npm licence ISC; README says MIT; last publish 2026-06-28): `no-literal-string`, default scope "plain text in JSX markup", flat-config preset for ESLint 9. ESLint 10 support UNVERIFIED.

**Catalog checks**

- `@eloqnt/cli` 0.9.1 (MIT on npm, pre-1.0; the linter the next-intl docs now recommend, "purpose-built for next-intl"): `eloqnt lint` with 12 rules — `duplicate-id`, `inconsistent-args`, `inconsistent-exact-plurals`, `invalid-locale`, `missing-other-case`, `missing-plural-count`, `missing-translation`, `orphan-message`, `structure-mismatch`, `superfluous-key`, `undefined-key`, `unreachable-plural-case`; JSON and PO; also `translateAI`, `reviewAI`, `login/logout/whoami` commands (hosted service). Pricing page returned 404 → cost/terms of the AI commands **UNVERIFIED**.
- `@lingual/i18n-check` 0.9.5 (MIT, last publish 2026-05-03): `missingKeys`, `invalidKeys` (type mismatch vs source), `unused`, `undefined`; ICU and i18next formats; next-intl support for unused-key detection marked experimental; does not document an "identical to source" check.
- FormatJS CLI `verify`: `--missing-keys`, `--structural-equality`, `--extra-keys`, `--source-locale`.
- Building block (local run): `@formatjs/icu-messageformat-parser` 3.5.23 parses a message to an AST; a 10-line walker returned argument name/type sets (`count:plural, date:date, amount:number`), exposed plural branch keys (`=0, one, few, many, other`) and threw `EXPECT_ARGUMENT_CLOSING_BRACE` on broken syntax. Combined with `new Intl.PluralRules(locale).resolvedOptions().pluralCategories` this gives exact placeholder-parity and plural-completeness checks.

**Pseudo-localisation**

- FormatJS CLI `compile --ast --pseudo-locale`: `xx-LS` (lengthen), `xx-AC` (uppercase), `xx-HA` (prefix), `en-XA` (accented + brackets), `en-XB` (bidi-mirrored).
- npm `pseudo-localization` 3.1.3 (MIT, ESM-only): strategies `accented` and `bidi`. **Not ICU-aware** — local run turned `{count, plural, one {# invoice} …} <b>{name}</b>` into `{ƈǿǿŭŭƞŧ, ƥŀŭŭřȧȧŀ, ǿǿƞḗḗ {…}} <ƀ>{ƞȧȧḿḗḗ}</ƀ>` (keywords, argument names and tags corrupted). Usable only on AST literal nodes.
- Lingui has a built-in `pseudoLocale` option (not applicable if we do not use Lingui).

**Screenshots**: Playwright 1.66.0 (Apache-2.0). `expect(page).toHaveScreenshot()` (options `maxDiffPixels`, `threshold`, `stylePath`; baselines are named per browser+platform, so generate and compare in the same environment; `--update-snapshots`). Per-project `use: { locale, timezoneId }` changes the browser locale/time zone only.

### Sources

- https://formatjs.github.io/docs/tooling/linter/ , https://formatjs.github.io/docs/tooling/cli/
- https://github.com/edvardchen/eslint-plugin-i18next
- https://next-intl.dev/docs/workflows/messages , https://cli.eloqnt.dev/docs
- https://github.com/lingualdev/i18n-check
- https://github.com/tryggvigy/pseudo-localization
- https://playwright.dev/docs/test-snapshots , https://playwright.dev/docs/emulation
- npm registry; local runs.

### Impact on design

CI gate (all blocking):

1. ESLint `formatjs/no-literal-string-in-jsx` (+ `no-literal-string-in-object` for `label`/`title`/`placeholder`-like props) across `app/` and shared UI; server-side producers get a custom rule/grep banning string literals passed to send/notify functions.
2. `i18n:validate` script (own, ~150 lines, parser-based): ICU syntax; argument name+type parity with `en`; tag parity; plural/selectordinal categories equal to CLDR set for the locale; missing/extra keys; value identical to source (allowlist for brand names/units); review-status consistency with the sidecar (§7); stale `sourceHash`.
3. Unused/undefined keys: `eloqnt lint` (`orphan-message`, `undefined-key`) or `i18n-check -u`; pick one after a spike — both are pre-1.0.
4. Pseudo-locales generated at test time by an AST walker (or FormatJS CLI): `en-XA` (expansion ~+40 %, accents) and `en-XB` (bidi) registered as dev-only locales with `dir` set accordingly.
5. Playwright projects `en`, `ru`, `kk`, `ar` (+ `en-XA`): set the app's locale cookie/user preference (not just the browser locale), fixed `timezoneId: 'Asia/Almaty'`, fixed `now`, self-hosted fonts, single Docker image for baselines; assert no horizontal overflow in addition to pixel diffs.

---

## 7. Translation workflow

### Findings

- **Catalog formats in the candidate stack**: next-intl reads plain JSON (nested namespaces) and, via the experimental extractor, PO or custom codecs; its docs note JSON "can't hold extra metadata like file references or descriptions" whereas PO stores key in `msgctxt`, source in `msgid`, descriptions and references. Lingui: PO default, with translator comments/origins/obsolete flag. FormatJS: JSON with `defaultMessage`/`description`, formatters for several TMS JSON dialects. Review state is not part of plain JSON in any of them.
- **Weblate**: licence **GPL-3.0-or-later**; PyPI `Weblate` **2026.12.2** (uploaded 2026-12-11) — monthly calendar-versioned releases; 6.2k stars. Checks include **ICU MessageFormat** (`icu-message-format` flag: "Syntax errors and/or placeholder mismatches in ICU MessageFormat strings"), placeholders, and "Unchanged translation" (`same`). MT backends include OpenAI, Azure OpenAI, Anthropic, Mistral, Ollama, DeepL, Google, Yandex, LibreTranslate and others; results appear as automatic suggestions or via automatic translation. Tight Git integration. How per-string review state is persisted for monolingual JSON files: UNVERIFIED.
- **Tolgee**: repo licence file — Apache-2.0 except `ee/` and `webapp/src/ee`, which are under a separate licence; latest release **v3.258.0 (2026-12-11)**; 4.2k stars; states: untranslated / translated (not reviewed) / reviewed; MT providers DeepL, Google, AWS, Azure plus an "AI translator"; in-context editing; Docker self-hosting. ICU support not confirmed on the pages read (UNVERIFIED).
- **Traduora**: AGPL-3.0; 2.1k stars; latest release v0.23.0 (25 Oct, year not shown on the page); README warns that 0.21.0/0.22.0 shipped a publicly known default admin password; ICU not mentioned. Not recommended.
- **Machine translation of catalogs**: evidence relevant to validation — in a 2026 shared-task paper one general-purpose MT LLM produced Kazakh output **in Arabic script** instead of Cyrillic, and a smaller variant produced other languages entirely (§8). So script/language checks on MT output are mandatory, in addition to ICU parity checks (parser approach verified in §6).

### Sources

- https://next-intl.dev/docs/usage/plugin , https://next-intl.dev/docs/usage/extraction , https://lingui.dev/ref/catalog-formats
- https://github.com/WeblateOrg/weblate ; https://pypi.org/pypi/Weblate/json ; https://docs.weblate.org/en/latest/user/checks.html ; https://docs.weblate.org/en/latest/admin/machine.html
- https://github.com/tolgee/tolgee-platform ; https://raw.githubusercontent.com/tolgee/tolgee-platform/main/LICENSE ; https://github.com/tolgee/tolgee-platform/releases ; https://docs.tolgee.io/platform/translation_process/translation_states
- https://github.com/ever-co/ever-traduora , https://github.com/ever-co/ever-traduora/releases
- https://aclanthology.org/2026.loresmt-1.19.pdf

### Impact on design

- **Format**: nested JSON with ICU MF1, one directory per locale, split by namespace: `locales/<tag>/<namespace>.json`.
- **Locale registry**: `locales/<tag>/locale.json` — `{ name, nativeName, dir, script, formatLocale, fallback: [...], status: "reviewed" | "machine" | "partial", whatsappCode, fonts? }`. Adding a locale = adding a directory; the app discovers it at runtime.
- **Review status per message per locale**: sidecar `locales/<tag>/<namespace>.meta.json` keyed by message key: `{ state: "reviewed" | "machine" | "edited" | "stale", sourceHash, engine, model, translatedAt, reviewedBy, reviewedAt }`. `sourceHash` (hash of the English string) makes staleness mechanical. Keeping metadata out of the catalog keeps catalogs loadable by any ICU tool and by a TMS.
- **Start with files in Git** (three launch locales, human-reviewed via pull requests). Introduce a self-hosted TMS when non-developers translate regularly: **Weblate** first choice (ICU check, Git-native, LLM MT backends; GPL is fine for an internally hosted tool), **Tolgee** second (Apache-2.0 core; check which needed features sit under `ee/`).
- **`i18n:translate <tag>` script**: for each missing/stale key send source + description + glossary + target-locale plural categories to the LLM; reject output unless it (1) parses, (2) has identical argument names/types and tags, (3) has exactly the CLDR plural categories of the target, (4) is in the expected script (Unicode script property; e.g. `kk` ⇒ Cyrillic), (5) is not identical to the source, (6) is within a length ratio; write with `state: "machine"` and set registry `status: "machine"`.
- **UI labelling**: language picker shows a badge from the registry ("machine-translated, not yet reviewed"); a dismissible notice on first use; mixed locales (`partial`) fall back per key to the fallback chain and count as such in a coverage report.

---

## 8. User-generated content translation

### Findings

- **Language identification tools**

| Tool | Licence | Languages | Kazakh / Kyrgyz / Russian | Notes |
|---|---|---|---|---|
| CLD3 (`google/cld3`) | Apache-2.0 | ~100 | kk, ky, ru all listed | repository **archived 2024-06-15** |
| lingua (`lingua-rs` 1.8.x) | Apache-2.0 | 75 | Kazakh, Russian yes; **Kyrgyz, Uzbek, Tatar not supported** | n-grams 1–5; experimental mixed-language detection |
| fastText `lid.176` | **CC BY-SA 3.0** | 176 | kk, ky, ru listed | 126 MB `.bin` / 917 kB `.ftz` |
| GlotLID v4 | Apache-2.0 "with additional notices" | 2,448 labels (`kaz_Cyrl`-style) | — | 781 MB (small: 131 MB); author advises against very short sentences; macro-F1 on 20-character lines .946 (small: .747) |

- No published Kazakh-vs-Kyrgyz confusion figures were found for any of these (**UNVERIFIED**). OpenLID-v3 (2026) studies other close-language clusters, not Turkic.
- **Smoke test** (local, 24 self-written short business messages; indicative only, not a benchmark): `cld3-asm` 4.0.0 — Kazakh 7/7, Kyrgyz 5/7, Russian 3/5, kk+ru code-switched 1/3; `tinyld` 1.3.4 — Kazakh 7/7, Russian 5/5, but Kyrgyz 0/7 (no Kyrgyz model; labelled mn/kk/ru); `franc` 6.2.0 — unreliable on all short text; `eld` 2.1.1 (large) — Kazakh 0/7 (not supported). One-word messages ("Жарайды", "Макул", "Хорошо") defeat every statistical detector.
- **Deterministic signal from CLDR 49 exemplar sets**: Kazakh main exemplars include `ә ғ қ ң ө ұ ү һ і`; Kyrgyz adds only `ң ө ү` to the Russian set (and treats `в ф ц щ ь` as auxiliary). Hence any of **`ә ғ қ ұ һ і` ⇒ Kazakh (not Kyrgyz, not Russian)**; only `ң ө ү` ⇒ Kazakh-or-Kyrgyz (ambiguous); none ⇒ undetermined (Russian or short Turkic text).
- **MT quality for Kazakh — published evidence**
  - KazParC (2024): 371,902 human-translated parallel sentences across kk/en/ru/tr, CC BY 4.0; the accompanying NMT model is reported "on par with, and in certain instances, surpasses" two major commercial MT services by BLEU/chrF (abstract; no figures read).
  - LoResMT 2026 shared-task paper, Russian→Kazakh, chrF on the private test set (original / cleaned): language-pair-specific model 76.24 / 80.28; NLLB-200-3.3B 54.08 / 56.57; TranslateGemma-27B 51.08 / 53.36; a Kazakh-tuned 8B LLM 51.12 / 53.39; TranslateGemma-4B 39.36 / 40.78; copy-source baseline 22.32 / 17.23. One 7B MT model emitted Kazakh in Arabic script; its 1.8B sibling emitted unrelated languages. Conclusion of the paper: pair-specific systems beat general multilingual models. The paper also found 278 corrupt pairs in a 4,626-pair test set — public Kazakh test data is noisy.
  - WMT25 general task (30 language pairs): no Kazakh/Turkic results found in what was read.
  - **No published head-to-head evaluation of current proprietary frontier LLMs on kk↔en / kk↔ru was found (UNVERIFIED).** A 2024 SIGTURK paper and KazMMLU (2025) evaluate LLMs on Kazakh tasks other than MT (seen only as search summaries).

### Sources

- https://github.com/google/cld3 , https://github.com/pemistahl/lingua-rs , https://fasttext.cc/docs/en/language-identification.html , https://github.com/cisnlp/GlotLID , https://arxiv.org/abs/2602.13139
- https://raw.githubusercontent.com/unicode-org/cldr/release-49/common/main/kk.xml , …/ky.xml , …/ru.xml (exemplarCharacters)
- https://arxiv.org/abs/2403.19399
- https://aclanthology.org/2026.loresmt-1.19.pdf
- https://aclanthology.org/anthology-files/pdf/wmt.real/2025.wmt-1.1.pdf (search summary only)
- Local smoke test (npm `cld3-asm`, `tinyld`, `franc`, `eld`).

### Impact on design

- **Storage pattern**: `content(id, original_text, original_lang, original_script, lang_confidence, lang_source)` immutable; `content_translation(content_id, target_locale, text, source_hash, engine, model_version, prompt_version, created_at, reviewed, reviewed_by, reviewed_at)`; canonical English is simply the `en` row and is what search/analytics/LLM reasoning use. Never overwrite the original; UI shows "translated from Kazakh · show original"; edits invalidate by `source_hash`.
- **Language detection pipeline** for short/mixed chat text: (1) script detection (Cyrillic/Latin/Arabic/Hebrew); (2) exemplar-letter rule above; (3) conversation/user prior (profile language, previous messages); (4) LLM classification in the same call that translates, returning `{lang, script, mixed: bool, confidence}`; statistical detectors only as an offline cross-check. Store "mixed kk+ru" as a first-class value — code-switching is normal.
- Licence note: avoid shipping `lid.176` (CC BY-SA) inside the product; CLD3 is archived; GlotLID is large.
- **Quality guardrails for Kazakh MT**: script check on every output; glossary/terminology injection; chrF-based regression set from our own reviewed pairs (chrF is the metric used for Kazakh in the cited work); native-speaker spot review; label machine translations in the UI; allow one-tap "report bad translation".
- Run an internal evaluation (FLORES-style devtest + ~200 domain sentences, kk↔ru and kk↔en, human-rated) before fixing the engine — the literature does not answer which engine is best for this pair.

---

## 9. WhatsApp message templates per language

### Findings

- Meta's "Supported Languages" table for Cloud API templates (111 entries) includes: **Kazakh `kk`, Russian `ru`, English `en`, English (US) `en_US`, English (UK) `en_GB`, Arabic `ar`** (plus `ar_EG`, `ar_AE`, `ar_LB`, `ar_MA`, `ar_QA`), Hebrew `he`, Persian `fa`, Uzbek `uz`, Kyrgyz `ky_KG`, Turkish `tr`, Chinese `zh_CN`/`zh_HK`/`zh_TW`. Codes use underscores; there are **no script variants** (no way to register Latin-script Kazakh separately from `kk`). Tajik is not listed.
- Template fundamentals: "You must assign a template language code upon template creation"; "Template strings and variables are not translated by Meta"; same-name templates in different languages each count against the template limit; a template must be `APPROVED` to be sent; other statuses: in review, rejected, paused, disabled, appeal requested; quality ratings can lead to pausing.
- Errors: **132001** — template has no version in the requested language or is not approved; 132000 parameter count mismatch; 132005 translated text too long; 132012 parameter format mismatch; 132015 paused for low quality; 132016 disabled.
- Not checked today (**UNVERIFIED**): the 24-hour customer-service window rule for free-form messages, the `language.policy` field, and whether each language version is reviewed independently (strongly implied by per-language statuses but not stated on the page read).

### Sources

- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/supported-languages (also reachable from the older URL https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates/supported-languages)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
- https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes

### Impact on design

- Registry field `whatsappCode` per locale: `en → en` (or `en_US` — must equal the code the template was created with; they are distinct), `ru → ru`, `kk → kk`, `ar → ar`, `he → he`, `fa → fa`; a locale without a Meta code (future `kk-Latn`) maps to `null` and uses the fallback chain.
- Template bodies are generated from the same catalogs (ICU message → Meta positional `{{n}}` parameters via a build step) so wording is single-sourced; parameters are formatted server-side with the recipient's format locale.
- Keep a local table `wa_template(name, language, status, quality, updated_at)` synced from Meta; **select the language before sending**: user locale → locale fallback chain (`kk → ru → en`, `ar → en`) → first `APPROVED` entry. Treat 132001/132015/132016 as a trigger to refresh the table and retry once on the next language; record which language was actually sent.
- Plain-text bodies need Unicode isolates around user content (§4) — WhatsApp offers no markup for direction.
- Launch checklist: submit `en`, `ru`, `kk` versions of every template together; a new UI locale is not "complete" for the bot until its templates are approved.

---

## Recommended i18n architecture in ten bullets

1. **next-intl 4 without locale routing** in the Next.js App Router app; **`use-intl/core`** (`createTranslator`, `createFormatter`) in a shared `i18n` package for bot, notification, digest and LLM-explanation code — one set of ICU MessageFormat 1 JSON catalogs for everything. Fallback option: FormatJS (`@formatjs/intl` + `react-intl`).
2. **Runtime locale registry**: `locales/<bcp47>/locale.json` (+ namespace catalogs + sidecar metadata) discovered and loaded at runtime with caching; `Locale` is a validated string, `Messages` is typed from English only. Adding a locale = adding a directory.
3. **Message locale ≠ format locale**: `kk→kk-KZ`, `ru→ru-KZ`, `en→en-GB patterns + narrowSymbol` (no `en-KZ` in CLDR), explicit `timeZone`, named global formats for money/dates.
4. **Format on the server**; ship formatted strings to Client Components. Desktop Chrome strips Kazakh number/date data — force-polyfill (`@formatjs/intl-*`, `kk` data) only where client-side formatting is unavoidable.
5. **Per-user language preference** stored on the user record (mirrored to a cookie for pre-auth pages); the same preference drives WhatsApp/e-mail language; `Accept-Language` only as initial guess.
6. **RTL by construction**: `<html lang dir>` from the registry, Radix/shadcn `DirectionProvider`, Tailwind 4 logical utilities only (`ms/me/ps/pe`, `inset-s/e`), shadcn `rtl: true`, directional-icon allowlist, lint ban on physical utilities.
7. **Bidi isolation in the translator wrapper**: `<bdi>`/`dir="auto"` for interpolated user content in React, FSI…PDI in plain-text channels, LTR isolates for amounts/IDs/phones (MF1 does not isolate; MF2 would).
8. **Fonts self-hosted via `next/font/local`**: Inter (or Noto Sans) with `latin`, `latin-ext`, `cyrillic`, `cyrillic-ext`; Noto Sans Arabic/Hebrew on demand; Noto Sans Mono; precached by the service worker.
9. **CI gates**: ESLint no-literal-string rules; parser-based catalog validator (syntax, placeholder/tag parity, CLDR plural completeness, missing/extra/untranslated/stale keys); unused/undefined keys; pseudo-locales `en-XA`/`en-XB`; Playwright screenshots for `en`, `ru`, `kk`, `ar`.
10. **Translation provenance everywhere**: sidecar per-message state (`reviewed | machine | edited | stale` + source hash + engine/model/timestamps) for UI catalogs; `content_translation` rows with engine, model version, timestamp and reviewed flag for user content; machine-translated locales and content are visibly labelled; stay on MF1 and keep catalogs MF2-migratable.

---

## Deviations from the brief's assumptions

1. **`en-KZ` does not exist** in CLDR 49 or ICU; `Intl` resolves it to `en` (US date patterns, 12-hour clock, "KZT" instead of ₸). An explicit format-locale mapping is required.
2. **Kazakh is not fully supported by browsers' `Intl`**: desktop Chrome 158 ships only minimal data for `kk` (root number/date formats, English relative time, no collation). "Verify that `kk-KZ` produces sensible output" holds for Node, not for Chrome.
3. **Plain `ru` prints "KZT"**, only `ru-KZ` prints ₸; `en` needs `currencyDisplay: 'narrowSymbol'`.
4. **Kazakh has two ordinal categories** (many/other) in CLDR, not just the cardinal one/other pair named in the brief.
5. **`kk-Latn` is not in CLDR/ICU at all** (resolves to Cyrillic `kk`), and Kazakhstan has **no approved Latin alphabet and no transition date** (ministry briefing, 2026-09-08). `kk-Arab` does exist and is RTL. "Add kk-Latn later" needs custom date formatting and has no WhatsApp language code.
6. **Tailwind `start-*` / `end-*` are deprecated** (v4.2/4.3) in favour of `inset-s-*` / `inset-e-*`.
7. **shadcn/ui has built-in RTL since January 2026**, but automatic conversion covers only the newer styles and excludes Calendar, Pagination and Sidebar; portal content currently needs an explicit `dir`.
8. **"Drop in a catalog, no code change" is true only for UI strings.** It conflicts with next-intl's strict `Locale` typing and with bundler-resolved `import()`; a new script may need a font; WhatsApp templates need per-language Meta approval; RTL status and format locale must be declared in a registry entry.
9. **next-intl's own tooling has moved** to separate `@eloqnt/*` packages (pre-1.0, includes hosted AI commands); extraction and precompilation are experimental. `eslint-plugin-next-intl` on npm is stale (2024) and was not considered.
10. **The `pseudo-localization` package is not ICU-aware** and corrupts plural/select syntax; pseudo-locales must be produced from the parsed AST (FormatJS CLI or own walker).
11. **Font candidates in the brief are not all usable**: Manrope (Google Fonts build) lacks five Kazakh letters; Geist (shadcn default), Roboto, Open Sans and PT Sans lack ₸; JetBrains Mono lacks Kazakh letters. Kazakh letters and ₸ sit in the `cyrillic-ext` and `latin-ext` subsets.
12. **MessageFormat 2 is stable as a spec but not adoptable in our stack**: `Intl.MessageFormat` is Stage 1, date/time functions are Draft, React i18n libraries and lint tooling are MF1-only.
13. **Language-ID candidates**: CLD3 is archived; lingua has no Kyrgyz (cannot "distinguish Kazakh from Kyrgyz" by construction); fastText `lid.176` is CC BY-SA; statistical detectors fail on one-word and code-switched messages.
14. **Paraglide JS changed maintainer/organisation** and is Vite-centric; typesafe-i18n is not ICU.
15. `Intl.Locale#getTextInfo()` is absent in Node 22 (accessor `textInfo` only) while Chrome 158 has only the method — direction must come from the registry or a dual-path helper.

---

## Open questions / unverified

- **UNVERIFIED** — `Intl` data for `kk` on Chrome for Android, Safari (macOS/iOS), Firefox and Edge; only Chrome for Testing 158 on Linux and the Chromium `common.json` filter were checked. Needs a device matrix test before deciding polyfill scope.
- **UNVERIFIED** — primary government text on the Latin-alphabet status (eGov page not machine-readable); current statement rests on press reports of the 2026-09-08 briefing.
- **UNVERIFIED** — quality of current proprietary LLMs for kk↔en / kk↔ru translation (no published head-to-head found); Kazakh-vs-Kyrgyz confusion rates of LID tools. Both need an internal evaluation.
- **UNVERIFIED** — `@eloqnt/cli` pricing/terms for AI commands (pricing page 404) and long-term stability (0.9.x); `@lingual/i18n-check` next-intl support is "experimental".
- **UNVERIFIED** — react-intl/FormatJS specifics for RSC (guide exists, not read); ESLint 10 support of `eslint-plugin-i18next`; maintenance status of typesafe-i18n; Tolgee ICU validation; how Weblate persists review state for monolingual JSON; Traduora release year.
- **UNVERIFIED** — WhatsApp 24-hour free-form window rule, `language.policy`, and whether language versions are reviewed independently (not opened today).
- **UNVERIFIED** — Material Design / Apple HIG mirroring guidance (pages not machine-readable; Mozilla and Microsoft guidance used instead); Recharts behaviour under `dir="rtl"` (docs silent).
- **Lightly verified** — Stable status of MF2 `:string`/`:number`/`:integer` (from release-note summaries, marker not seen in the spec excerpt); ICU 79 MF2 API maturity (homepage summary only).
- **Decisions needed from the business**: show tiyn (2 decimals) or whole tenge; English date style (day-month order, 24-hour clock); whether charts mirror in RTL locales (needs a native Arabic/Hebrew/Persian reviewer); which RTL locale is the reference for screenshots (`ar` assumed; note `ar-EG`/`ar-SA` use Arabic-Indic digits and `fa` defaults to the Persian calendar — decide whether business dates stay Gregorian with Latin digits); fallback chain for Kazakh users in WhatsApp (`kk → ru → en` assumed).
- **To test in a spike**: runtime catalog loader with cache invalidation under Next.js 16; hydration behaviour when a Client Component formats numbers for `kk`; `shadcn migrate rtl` idempotency; Playwright baseline stability with Arabic shaping.
