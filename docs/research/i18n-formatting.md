# i18n formatting on the server: Node 26 Intl for Kazakhstan

Status: local-run evidence, all runs on **2026-12-12**. Every statement below was observed by running
the code shown; nothing is quoted from memory. It complements `06-internationalisation.md` (that
research used Node 22 and a browser) and records what `src/modules/i18n/format.ts` relies on.

## Environment

```
$ node -p "JSON.stringify({node: process.version, icu: process.versions.icu, cldr: process.versions.cldr, unicode: process.versions.unicode, tz: process.versions.tz})"
{"node":"v26.15.0","icu":"78.3","cldr":"48.0","unicode":"17.0","tz":"2026e"}
```

Node's bundled ICU is full-ICU: every locale below resolved without extra data packages. The
regression tests that pin these outputs are `tests/i18n-format.test.ts`.

## 1. Which formatting locale per interface locale

`new Intl.NumberFormat(locale, { style: 'currency', currency: 'KZT' })`, value `1234567.89`:

| Requested | Output | `resolvedOptions().locale` |
|---|---|---|
| `en` | `KZT 1,234,567.89` | `en` |
| `en-KZ` | `KZT 1,234,567.89` | `en` (no en-KZ data: falls back to US English) |
| `en-GB` | `KZT 1,234,567.89` | `en-GB` |
| `ru` | `1 234 567,89 KZT` | `ru` |
| `ru-KZ` | `1 234 567,89 ₸` | `ru-KZ` |
| `kk` | `1 234 567,89 ₸` | `kk` |
| `kk-KZ` | `1 234 567,89 ₸` | `kk-KZ` |
| `kk-Latn` | `1 234 567,89 ₸` | `kk` (no Latin-script Kazakh data; Cyrillic patterns) |
| `ar` | `1,234,567.89 KZT` (starts with U+200F) | `ar` |

With `currencyDisplay: 'narrowSymbol'`, `en` and `en-GB` print `₸1,234,567.89`.

`Intl.NumberFormat.supportedLocalesOf(['en-KZ', 'kk-KZ', 'ru-KZ'])` returns all three, although
en-KZ resolves to `en`: `supportedLocalesOf` cannot be used to detect missing regional data, so the
i18n lint compares the requested and the resolved locale instead (`format-locale` warning).

Group separators in `ru-KZ` and `kk-KZ` are U+00A0 NO-BREAK SPACE, and U+00A0 also separates the
amount from `₸`.

**Consequences in the registry (`locales/<tag>/locale.json`):**

- `ru` → `formatLocale: "ru-KZ"`; plain `ru` prints `KZT` instead of `₸`.
- `kk` → `formatLocale: "kk-KZ"`.
- `en` → `formatLocale: "en-GB"`, `currencyDisplay: "narrowSymbol"`. **Draft — to be approved:**
  en-GB gives day-month order and a 24-hour clock (table in §3); there is no en-KZ in CLDR.

## 2. Money held as minor units

KZT has two minor digits:
`new Intl.NumberFormat('en', { style: 'currency', currency: 'KZT' }).resolvedOptions().maximumFractionDigits` → `2`.

`Intl.NumberFormat.prototype.format` accepts a decimal **string** and formats it exactly:

```
new Intl.NumberFormat('ru-KZ', { style: 'currency', currency: 'KZT' }).format('123456789012345678901.23')
→ "123 456 789 012 345 678 901,23 ₸"
```

So `formatMoney(minorUnits: string | bigint, currency, locale)` converts minor units to a decimal
string with BigInt arithmetic (`"123456"` → `"1234.56"`) and never goes through `Number`. Compact
notation without explicit digits rounds 18.6 billion to `19 млрд ₸` (ECMA-402 compact rounding); the
module sets `maximumFractionDigits: 1` and gets `18,6 млрд ₸`.

## 3. Dates and times

`new Intl.DateTimeFormat(locale, { dateStyle, timeStyle: 'short', timeZone: 'Asia/Almaty' })` for
`2026-12-12T09:05:00Z`:

| Locale | full | medium | short |
|---|---|---|---|
| `en` | Saturday, December 12, 2026 at 2:05 PM | Dec 12, 2026, 2:05 PM | 12/12/26, 2:05 PM |
| `en-GB` | Saturday, 12 December 2026 at 14:05 | 12 Dec 2026, 14:05 | 12/12/2026, 14:05 |
| `ru-KZ` | суббота, 12 декабря 2026 г. в 14:05 | 12 дек. 2026 г., 14:05 | 12.12.2026, 14:05 |
| `kk-KZ` | 2026 ж. 12 желтоқсан, сенбі, 14:05 | 2026 ж. 12 жел., 14:05 | 12.12.26, 14:05 |

Relative time (`Intl.RelativeTimeFormat('kk-KZ', { numeric: 'auto' })`): one day back → `кеше`,
three hours back → `3 сағат бұрын`; Russian → `3 часа назад`.

## 4. Time zone Asia/Almaty

Scanning `Intl.DateTimeFormat('en', { timeZone: 'Asia/Almaty', timeZoneName: 'longOffset' })` hour by
hour through 2024 shows one change in the bundled tz data (2026e):

```
Almaty transition at 2024-02-29T18:00:00.000Z GMT+06:00 -> GMT+05:00
```

On 2026-12-12 every Kazakhstan zone in the data (`Asia/Almaty`, `Asia/Qostanay`, `Asia/Aqtau`,
`Asia/Aqtobe`, `Asia/Oral`, `Asia/Atyrau`, `Asia/Qyzylorda`) is GMT+05:00. Dates must therefore be
formatted with the tz database, never with a fixed offset: `2024-01-01T18:30:00Z` is 2 January 00:30
in Almaty, while `2026-12-12T18:30:00Z` is 12 December 23:30 (both pinned in the tests).

The default time zone `Asia/Almaty` for people without their own setting is a **draft — to be
approved** (`src/modules/i18n/defaults.ts`; the `users.time_zone` column default matches it).

## 5. Plural categories (CLDR 48 via Intl.PluralRules)

| Locale | cardinal | ordinal |
|---|---|---|
| en | one, other | one, two, few, other |
| ru | one, few, many, other | other |
| kk | one, other | many, other |
| ar | zero, one, two, few, many, other | other |

The registry declares these per locale and the i18n lint fails when a declaration or a catalog
plural disagrees with `Intl.PluralRules` (`locale-plurals`, `plural-categories`).

## 6. Text direction

`new Intl.Locale('ar').getTextInfo()` → `{"direction":"rtl"}` (the method exists in Node 26). The
registry still stores `dir` explicitly, because pseudo-locales (`ar-XB`) and future locales need a
value that does not depend on the runtime.

## 7. Why format on the server

Research 06 §3 found that desktop Chrome ships little Kazakh formatting data. Node's full ICU has it
(tables above), so money, dates and relative times are formatted by `format.ts` on the server with
the registry's `formatLocale` and passed into messages as strings. Messages that format dates or
currency themselves get a `format-in-message` lint warning, because next-intl formats them with the
message locale (`en`), not the formatting locale (`en-GB`).
