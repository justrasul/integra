// Renders the architecture page as HTML strings, from content.mjs and strings.mjs. Pure functions with
// no DOM and no Node.js APIs: build.mjs uses them to write the static page (Russian by default), and
// the browser (app.js) uses the same functions to re-render the page in another language. All text is
// escaped here; nothing user-supplied ever reaches these functions.
//
// Every element that shows a number either carries data-src with the ids of its sources (see
// content.mjs, `sources`) or is page metadata marked data-meta (dates, the commit, the source list).
// tests/architecture-build.test.ts checks this on the built page.

export const LANGS = ['en', 'ru', 'kk'];

// --- Helpers -------------------------------------------------------------------------------------

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Builds the render context for one language. */
export function makeCtx({ content, strings, what, lang, brand = null, builtOn = '' }) {
  // An unknown language is the page's default language, never a silent switch to English.
  if (!LANGS.includes(lang)) lang = content.meta.defaultLang;
  const li = Math.max(0, LANGS.indexOf(lang));
  // One text in the current language: [en, ru, kk], falling back to English.
  const pick = (a) => (Array.isArray(a) ? a[li] || a[0] : '');
  // Kazakh uses the same separators as Russian (space for thousands, comma for decimals). Browsers ship
  // little Kazakh formatting data (ADR 0009), so Russian rules are used for both.
  const nf = (opts) => new Intl.NumberFormat(lang === 'en' ? 'en' : 'ru', opts);
  const num = (v, digits) =>
    nf(digits === undefined ? {} : { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
      v,
    );
  const k = (key) => pick(content.ui[key] || strings[key]);
  // A unit in the form that fits the number: the string holds the forms, separated by "|" (English
  // one|other, Russian one|few|many, Kazakh one form).
  const rules = new Intl.PluralRules(lang === 'en' ? 'en' : 'ru');
  const plural = (n, key) => {
    const forms = k(key).split('|');
    if (forms.length === 1) return forms[0];
    const cat = rules.select(n);
    if (forms.length === 2) return forms[cat === 'one' ? 0 : 1];
    return forms[cat === 'one' ? 0 : cat === 'few' ? 1 : 2];
  };
  // "2026-12-13" as the language writes a date: 13 December 2026 in English, 13.12.2026 otherwise.
  const date = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return lang === 'en'
      ? new Intl.DateTimeFormat('en-GB', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(new Date(Date.UTC(y, m - 1, d)))
      : `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`;
  };
  const srcById = new Map(content.sources.map((s) => [s.id, s]));
  return {
    C: content,
    S: strings,
    W: what,
    lang,
    li,
    T: pick,
    num,
    k,
    plural,
    date,
    brand,
    builtOn,
    srcById,
  };
}

const ids = (src) => [...new Set((src || []).map(([id]) => id))];
const dataSrc = (src) => `data-src="${esc(ids(src).join(' '))}"`;

/** Short, readable name of a source: "ADR 0007", "Research 02", a file name, a host. */
export function srcLabel(ctx, s) {
  if (!s) return '';
  if (s.commit) return `${ctx.k('commit')} ${s.commit}`;
  if (s.url) return new URL(s.url).hostname.replace(/^www\./, '');
  const m = /^(ADR \d{4}|RFC \d+)/.exec(s.title);
  if (m) return m[1];
  const r = /^Research (\d{2})/.exec(s.title);
  if (r) return `${ctx.k('researchWord')} ${r[1]}`;
  const parts = s.path.split('/').filter(Boolean);
  const last = parts[parts.length - 1] || s.path;
  return s.path.endsWith('/') ? `${last}/` : last;
}

/** "Sources: ADR 0007 · Decision 1–3; VERIFY.md · Commands". */
/**
 * A place in the security record for a page that is not in English. The record is English, so the
 * names of its headings stay as it writes them, in quotation marks; the words between them ("checks
 * DL-41 to DL-47") follow the language of the page.
 */
function secWhere(ctx, where) {
  return where
    .split('; ')
    .map((part) => {
      const checks = /^(checks?) (.+)$/.exec(part);
      if (checks) {
        const word = checks[1] === 'check' ? ctx.k('secCheckRef') : ctx.k('secChecksRef');
        return esc(word.replace('{x}', checks[2].replace(/ to /g, '–')));
      }
      const at = part.indexOf(': ');
      const head = at < 0 ? part : part.slice(0, at);
      return `«<span lang="en">${esc(head)}</span>»${esc(at < 0 ? '' : part.slice(at))}`;
    })
    .join('; ');
}

export function srcNote(ctx, src, cls = 'src') {
  if (!src?.length) return '';
  const parts = src.map(([id, where]) => {
    const s = ctx.srcById.get(id);
    const label = esc(srcLabel(ctx, s));
    // Section references are quoted as the (English) documents write them.
    let w = where ? ` <span class="where" lang="en">· ${esc(where)}</span>` : '';
    if (where && id === 'secCheck' && ctx.lang !== 'en') {
      w = ` <span class="where">· ${secWhere(ctx, where)}</span>`;
    }
    return `<a href="#src-${esc(id)}">${label}</a>${w}`;
  });
  const word = src.length > 1 ? ctx.k('sources') : ctx.k('source');
  return `<p class="${cls}" ${dataSrc(src)}><span class="src-k">${esc(word)}:</span> ${parts.join('; ')}</p>`;
}

const tagChip = (ctx, tag) => (tag ? `<span class="tag tag-${esc(tag)}">${esc(ctx.k(tag))}</span>` : '');

const statusChip = (ctx, status) =>
  status
    ? `<span class="chip st-${esc(status)}"><i aria-hidden="true"></i>${esc(ctx.T(ctx.C.statuses[status].label))}</span>`
    : '';

const icon = {
  check:
    '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  cross:
    '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  warn: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5l6 11H2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6.5v3.2M8 11.6v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  arrow:
    '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h11M9 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  out: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 11l6-6M6 5h5v5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  dot: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  home: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 7.5L8 3l5.5 4.5V13h-11z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  // Defence: a hexagonal shield, as in the 3D model. Full = proven, with a gap and stripes = holds in
  // part, dashed outline = not built yet; the bolt is the attack.
  shield:
    '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.6l5.5 3.2v6.4L8 14.4l-5.5-3.2V4.8z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  proven:
    '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.6l5.5 3.2v6.4L8 14.4l-5.5-3.2V4.8z" fill="currentColor" fill-opacity=".22" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M5.4 8.2l1.9 1.9 3.4-3.9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  partial:
    '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.6 13.5L8 14.4l-5.5-3.2V4.8L8 1.6l2.2 1.3M13.5 7.6v3.6l-1.3.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.6 9.6l4.2-4.2M6.4 11.2l3.4-3.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  not_built:
    '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.6l5.5 3.2v6.4L8 14.4l-5.5-3.2V4.8z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-dasharray="2.4 2"/></svg>',
  bolt: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.2 1.5L3.5 9h3.6l-1 5.5L12.5 7H8.6z" fill="currentColor"/></svg>',
  info: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 7.2v4M8 4.8v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  alert:
    '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l6.3 11.5H1.7z" fill="currentColor"/><path d="M8 6.4v3.3M8 11.5v.1" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></svg>',
};

// A bar with a 4 px rounded data end and a square end at the baseline: a rounded rect plus a square
// rect over its first half. Geometry is in percent of the plot width, so the SVG needs no viewBox and
// its text keeps its CSS size at every width.
const pct = (v) => `${+v.toFixed(3)}%`;
function bar(x0, w, y, h, cls, roundEnd = true) {
  if (w <= 0) return '';
  if (!roundEnd) return `<rect class="${cls}" x="${pct(x0)}" y="${y}" width="${pct(w)}" height="${h}"/>`;
  return `<rect class="${cls}" x="${pct(x0)}" y="${y}" width="${pct(w)}" height="${h}" rx="4"/><rect class="${cls}" x="${pct(x0)}" y="${y}" width="${pct(w / 2)}" height="${h}"/>`;
}

function chartHead(ctx, ch, extraTag) {
  const tag = ch.tag || extraTag;
  return `<figcaption class="ch-head">${tag ? `<div class="badges">${tagChip(ctx, tag)}</div>` : ''}<h3>${esc(ctx.T(ch.title))}</h3><p class="ch-sub">${esc(ctx.T(ch.subtitle))}</p></figcaption>`;
}

const swatch = (cls) =>
  `<svg class="sw" width="12" height="12" aria-hidden="true"><rect class="${cls}" width="12" height="12" rx="3"/></svg>`;

function tableDetails(ctx, head, rows) {
  const th = head
    .map((h) => `<th scope="col">${h ? esc(h) : `<span class="vh">${esc(ctx.k('rowHead'))}</span>`}</th>`)
    .join('');
  const body = rows
    .map(
      (r) =>
        `<tr><th scope="row">${esc(r[0])}</th>${r
          .slice(1)
          .map((c) => `<td>${esc(c)}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  return `<details class="tbl"><summary>${esc(ctx.k('showTable'))}</summary><div class="tbl-wrap"><table><caption class="vh">${esc(ctx.k('tableCaption'))}</caption><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></div></details>`;
}

// Axis tick labels along the bottom of a percent-based plot.
function axis(ticks, max, fmt, title) {
  const t = ticks
    .map((v, i) => {
      const anchor = i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle';
      return `<text x="${pct((v / max) * 100)}" y="12" text-anchor="${anchor}">${fmt(v)}</text>`;
    })
    .join('');
  return `<svg class="axis" width="100%" height="16" aria-hidden="true">${t}</svg>${title ? `<p class="axis-title">${title}</p>` : ''}`;
}

function grid(ticks, max, h) {
  return ticks
    .map(
      (v, i) =>
        `<line class="${i === 0 ? 'base' : 'grid'}" x1="${pct((v / max) * 100)}" x2="${pct((v / max) * 100)}" y1="0" y2="${h}"/>`,
    )
    .join('');
}

// --- Charts --------------------------------------------------------------------------------------

function chartSpeech(ctx, ch) {
  const { T, num } = ctx;
  const max = 50;
  const ticks = [0, 10, 20, 30, 40, 50];
  const unit = ctx.k('unitPercent');
  const val = (s, v) => `${s.approx ? '≈' : ''}${num(v, s.id === 'kkAdapted' ? 2 : 1)}`;
  const legend = ch.series
    .map(
      (s, i) =>
        `<li>${swatch(`s${i + 1}`)}<span>${esc(T(s.label))}${s.approx ? ` <em>(${esc(ctx.k('approx'))})</em>` : ''}</span></li>`,
    )
    .join('');
  const groups = ch.categories
    .map((c, ci) => {
      const first = ci === 0;
      const rowH = first ? 30 : 16;
      const h = ch.series.length * rowH + 4;
      let g = grid(ticks, max, h);
      ch.series.forEach((s, si) => {
        const v = s.values[c.id];
        const y = si * rowH + (first ? 16 : 3);
        const tip = `${T(s.label)} · ${T(c.label)}: ${val(s, v)} ${unit}`;
        g += `<g class="mk" data-tip="${esc(tip)}"><rect class="hit" x="0" y="${y - (first ? 15 : 3)}" width="100%" height="${rowH}"/>`;
        if (first) g += `<text class="dl" x="0" y="${y - 4}">${esc(T(s.label).split(',')[0])}</text>`;
        g += bar(0, (v / max) * 100, y, 10, `s${si + 1}`);
        g += `<text class="v" x="${pct((v / max) * 100)}" dx="6" y="${y + 9}">${esc(val(s, v))}</text></g>`;
      });
      return `<div class="grp"><div class="grp-l">${esc(T(c.label))}</div><svg class="bars" width="100%" height="${h}" aria-hidden="true">${g}</svg></div>`;
    })
    .join('');
  const alt = ch.series
    .map(
      (s) =>
        `${T(s.label)}: ${ch.categories.map((c) => `${T(c.label)} ${val(s, s.values[c.id])} ${unit}`).join(', ')}`,
    )
    .join('. ');
  const table = tableDetails(
    ctx,
    ['', ...ch.categories.map((c) => `${T(c.label)}, ${unit}`)],
    ch.series.map((s) => [T(s.label), ...ch.categories.map((c) => val(s, s.values[c.id]))]),
  );
  const take = ctx.C.features.find((f) => f.id === 'stt_risk');
  return `<figure class="chart wide narrow-plot" id="chart-speech" ${dataSrc([...ch.src, ...ch.series.flatMap((s) => s.src), ...take.src])}>${chartHead(ctx, ch)}
<p class="take">${esc(T(take.hook))}</p>
<ul class="legend">${legend}</ul>
<div class="plot" role="img" aria-label="${esc(`${T(ch.title)}. ${alt}.`)}">${groups}${axis(ticks, max, (v) => num(v), esc(ctx.k('werAxis')))}</div>
<p class="note">${esc(T(ch.note))}</p>${table}
${srcNote(ctx, [...ch.series.flatMap((s) => s.src), ...ch.src])}</figure>`;
}

function chartTime(ctx, ch) {
  const { T, num } = ctx;
  // The scale ends above the longest bar, so that its value label fits inside the plot on a phone.
  const max = 600;
  const ticks = [0, 200, 400, 600];
  const min = ctx.k('unitMin');
  const segs = ch.segments;
  const legend = segs
    .map((s, i) => `<li>${swatch(`o${i + 1}`)}<span>${esc(T(s.label))}</span></li>`)
    .join('');
  const groups = ch.groups
    .map((g) => {
      const bars = ch.bars.filter((b) => b.group === g.id);
      const rowH = 34;
      const h = bars.length * rowH;
      let svg = grid(ticks, max, h);
      bars.forEach((b, bi) => {
        const y = bi * rowH + 16;
        const tip = `${T(g.label)} — ${T(b.label)}: ${segs.map((s) => `${T(s.label)} ${num(b.values[s.id])} ${min}`).join(', ')}; ${ctx.k('total').toLowerCase()} ${num(b.total)} ${min}`;
        svg += `<g class="mk" data-tip="${esc(tip)}"><rect class="hit" x="0" y="${y - 16}" width="100%" height="${rowH}"/><text class="dl" x="0" y="${y - 4}">${esc(T(b.label))}</text>`;
        let x = 0;
        const parts = segs.filter((s) => b.values[s.id] > 0);
        parts.forEach((s, pi) => {
          const w = (b.values[s.id] / max) * 100;
          svg += bar(x, w, y, 12, `o${segs.indexOf(s) + 1}`, pi === parts.length - 1);
          x += w;
        });
        // 2 px surface gaps between segments.
        let gx = 0;
        parts.slice(0, -1).forEach((s) => {
          gx += (b.values[s.id] / max) * 100;
          svg += `<line class="gap" x1="${pct(gx)}" x2="${pct(gx)}" y1="${y}" y2="${y + 12}"/>`;
        });
        svg += `<text class="v" x="${pct((b.total / max) * 100)}" dx="6" y="${y + 10}">${esc(`${num(b.total)} ${min}`)}</text></g>`;
      });
      return `<div class="grp"><div class="grp-l">${esc(T(g.label))}</div><svg class="bars" width="100%" height="${h}" aria-hidden="true">${svg}</svg></div>`;
    })
    .join('');
  const alt = ch.bars
    .map((b) => `${T(ch.groups.find((g) => g.id === b.group).label)}, ${T(b.label)}: ${num(b.total)} ${min}`)
    .join('; ');
  const table = tableDetails(
    ctx,
    ['', ...segs.map((s) => `${T(s.label)}, ${min}`), `${ctx.k('total')}, ${min}`],
    ch.bars.map((b) => [
      `${T(ch.groups.find((g) => g.id === b.group).label)} — ${T(b.label)}`,
      ...segs.map((s) => num(b.values[s.id])),
      num(b.total),
    ]),
  );
  // Monthly hours: the highlighted scenario as two figures, then the full model as a table.
  const m = ch.monthly;
  const hl = m.rows.find((r) => r.deadShare === m.highlight.deadShare);
  const hc = hl.hours.find((h) => h.topics === m.highlight.topics);
  const hrs = ctx.k('unitHours');
  const pctU = ctx.k('unitPercent');
  const head = m.columns.map((c) => `<th scope="col">${num(c)}</th>`).join('');
  const rows = m.rows
    .map((r) => {
      const cells = r.hours
        .map((h) => {
          const on = r.deadShare === m.highlight.deadShare && h.topics === m.highlight.topics;
          return `<td${on ? ' class="hl"' : ''}><b>${num(h.exec)}</b> / ${num(h.all)}</td>`;
        })
        .join('');
      return `<tr><th scope="row">${num(r.deadShare)} ${pctU}</th>${cells}<td class="pt">${num(r.perTopicMin.exec)} / ${num(r.perTopicMin.all)}</td></tr>`;
    })
    .join('');
  const monthly = `<div class="monthly">
<h4>${esc(T(m.title))}</h4>
<div class="figs"><div class="fig"><span class="fig-v">${num(hc.exec)}<small> ${esc(hrs)}</small></span><span class="fig-l">${esc(ctx.k('execOnly'))}</span></div><div class="fig"><span class="fig-v">${num(hc.all)}<small> ${esc(hrs)}</small></span><span class="fig-l">${esc(ctx.k('allLeaders'))}</span></div></div>
<p class="take">${esc(T(ch.headline))}</p>
<div class="tbl-wrap"><table class="mt"><caption class="vh">${esc(T(m.title))}</caption><thead><tr><th scope="col">${esc(ctx.k('deadShare'))} \\ ${esc(ctx.k('topicsPerMonth'))}</th>${head}<th scope="col">${esc(ctx.k('perTopic'))}, ${esc(min)}</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="mt-key"><b>${esc(ctx.k('execOnly'))}</b> / ${esc(ctx.k('allLeaders'))}, ${esc(hrs)}</p></div>`;
  return `<figure class="chart wide" id="chart-time" ${dataSrc(ch.src)}>${chartHead(ctx, ch)}
<ul class="legend">${legend}</ul>
<div class="plot" role="img" aria-label="${esc(`${T(ch.title)}. ${alt}.`)}">${groups}${axis(ticks, max, (v) => num(v), esc(ctx.k('minutesAxis')))}</div>
<p class="note">${esc(T(ch.note))}</p>${table}${monthly}
${srcNote(ctx, ch.src)}</figure>`;
}

function chartRoadmap(ctx, ch) {
  const { T, num } = ctx;
  const stateKey = { done: 'stateDone', built: 'stateBuilt', now: 'stateNow', planned: 'statePlanned' };
  const items = ch.stages
    .map(
      (s) =>
        `<li class="rm-${esc(s.state)}" ${dataSrc(s.src)}><span class="rm-dot" aria-hidden="true">${s.state === 'done' || s.state === 'built' ? icon.check : ''}</span><div class="rm-body"><div class="rm-top"><span class="rm-n">${esc(ctx.k('stageWord'))} ${esc(num(s.n).replace('-', '−'))}</span><span class="rm-state">${esc(ctx.k(stateKey[s.state]))}</span></div><b>${esc(T(s.title))}</b><p>${esc(T(s.adds))}</p></div></li>`,
    )
    .join('');
  return `<figure class="chart wide" id="chart-roadmap" ${dataSrc([...ch.src, ...ch.stages.flatMap((s) => s.src)])}>${chartHead(ctx, ch)}
<ol class="roadmap">${items}</ol>
<p class="note">${esc(T(ch.note))}</p>
${srcNote(ctx, ch.src)}</figure>`;
}

function chartData(ctx, ch) {
  const { T } = ctx;
  const toneIcon = {
    home: icon.home,
    cross: icon.out,
    caution: icon.warn,
    never: icon.cross,
    minimised: icon.dot,
  };
  const head = ch.columns.map((c) => `<th scope="col">${esc(T(c.label))}</th>`).join('');
  const rows = ch.rows
    .map(
      (r) =>
        `<tr><th scope="row">${esc(T(r.label))}</th>${r.cells
          .map((code) => {
            const c = ch.codes[code];
            return `<td class="tone-${esc(c.tone)}"><span>${toneIcon[c.tone]}${esc(T(c.label))}</span></td>`;
          })
          .join('')}</tr>`,
    )
    .join('');
  const allow = {
    yes: ['allowYes', icon.check],
    conditional: ['allowConditional', icon.warn],
    never: ['edgeNever', icon.cross],
  };
  const flows = ch.flows
    .map((f) => {
      const [key, ic] = allow[f.allowed];
      return `<li class="fl-${esc(f.allowed)}" ${dataSrc(f.src)}><span class="fl-from">${esc(T(f.from))}</span><span class="fl-arrow" aria-hidden="true">${icon.arrow}</span><span class="fl-to">${esc(T(f.to))}</span><span class="fl-badge">${ic}${esc(ctx.k(key))}</span></li>`;
    })
    .join('');
  return `<figure class="chart wide" id="chart-data" ${dataSrc([...ch.src, ...ch.flows.flatMap((f) => f.src)])}>${chartHead(ctx, ch)}
<div class="tbl-wrap"><table class="matrix"><caption class="vh">${esc(T(ch.title))}</caption><thead><tr><th scope="col"><span class="vh">${esc(ctx.k('rowHead'))}</span></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
<h4>${esc(ctx.k('flowsTitle'))}</h4>
<ul class="flows">${flows}</ul>
<p class="note">${esc(T(ch.note))}</p>
${srcNote(ctx, ch.src)}</figure>`;
}

function chartQuality(ctx, ch) {
  const { T, num } = ctx;
  const tiles = ch.items
    .map(
      (it) =>
        `<div class="tile" ${dataSrc(it.src)}><span class="tile-v">${num(it.value)}${it.of ? `<small>/${num(it.of)}</small>` : ''}</span><span class="tile-l">${esc(T(it.label))}</span></div>`,
    )
    .join('');
  const f = ch.findings;
  const blocks = f.parts
    .map((p, i) => {
      const w = (p.value / f.found) * 100;
      const tip = `${T(p.label)}: ${num(p.value)} / ${num(f.found)}`;
      return `<g class="mk" data-tip="${esc(tip)}"><rect class="seg seg-${esc(p.id)}" x="${pct(f.parts.slice(0, i).reduce((a, q) => a + (q.value / f.found) * 100, 0))}" y="0" width="${pct(w)}" height="28" rx="4"/><text class="in in-${esc(p.id)}" x="${pct(f.parts.slice(0, i).reduce((a, q) => a + (q.value / f.found) * 100, 0))}" dx="8" y="19">${num(p.value)}</text></g>`;
    })
    .join('');
  // 2 px surface gap between the two blocks.
  const gapX = (f.parts[0].value / f.found) * 100;
  const legend = f.parts
    .map((p) => `<li>${swatch(`seg-${p.id}`)}<span>${esc(T(p.label))}</span></li>`)
    .join('');
  const alt = `${T(f.title)}: ${num(f.found)}; ${f.parts.map((p) => `${T(p.label)} ${num(p.value)}`).join(', ')}`;
  return `<figure class="chart wide" id="chart-quality" ${dataSrc([...ch.src, ...ch.items.flatMap((i) => i.src), ...f.src])}>${chartHead(ctx, ch)}
<div class="tiles">${tiles}</div>
<div class="findings" ${dataSrc(f.src)}><h4>${esc(T(f.title))}: ${num(f.found)}</h4>
<div class="plot" role="img" aria-label="${esc(alt)}"><svg class="seg-bar" width="100%" height="28" aria-hidden="true">${blocks}<line class="gap" x1="${pct(gapX)}" x2="${pct(gapX)}" y1="0" y2="28"/></svg></div>
<ul class="legend">${legend}</ul>
<p class="note">${esc(T(f.note))}</p>${srcNote(ctx, f.src)}</div>
${srcNote(ctx, ch.src)}</figure>`;
}

function chartMeter(ctx, ch) {
  const { T, num } = ctx;
  const steps = ch.steps
    .map(
      (s, i) =>
        `<li class="who-${esc(s.who)}"><span class="who-n" aria-hidden="true">${i + 1}</span><b>${esc(T(s.label))}</b><p>${esc(T(s.does))}</p></li>`,
    )
    .join('');
  const crit = ch.criteria
    .map(
      (c) =>
        `<li${c.byRules ? ' class="rules"' : ''}><span class="cr-l">${esc(T(c.label))}</span><span class="cr-w">${esc(ctx.k('weight'))} ${num(c.weight)}</span>${c.byRules ? `<span class="cr-r">${esc(ctx.k('byRules'))}</span>` : ''}${c.note ? `<span class="cr-n">${esc(T(c.note))}</span>` : ''}</li>`,
    )
    .join('');
  const levels = [];
  for (let v = ch.scale.min; v <= ch.scale.max; v += 1) levels.push(`<span>${num(v)}</span>`);
  const span = ch.total.max - ch.total.min;
  let bandSvg = '';
  ch.bands.forEach((b, i) => {
    const x = ((b.from - ch.total.min) / span) * 100;
    const next = ch.bands[i + 1];
    const end = next ? next.from : ch.total.max;
    const w = ((end - b.from) / span) * 100;
    bandSvg += `<g class="mk" data-tip="${esc(`${T(b.label)}: ${num(b.from)}–${num(b.to)}`)}"><rect class="b${i + 1}" x="${pct(x)}" y="0" width="${pct(w)}" height="16" rx="${i === 0 || !next ? 4 : 0}"/></g>`;
    if (i > 0) bandSvg += `<line class="gap" x1="${pct(x)}" x2="${pct(x)}" y1="0" y2="16"/>`;
  });
  const tickVals = [ch.total.min, ...ch.bands.slice(1).map((b) => b.from), ch.total.max];
  const bandNames = ch.bands
    .map((b, i) => {
      const end = ch.bands[i + 1] ? ch.bands[i + 1].from : ch.total.max;
      return `<span data-w="${Math.round(((end - b.from) / span) * 100)}">${esc(T(b.label))}</span>`;
    })
    .join('');
  const alt = `${T(ch.total.label)}. ${ch.bands.map((b) => `${T(b.label)} ${num(b.from)}–${num(b.to)}`).join(', ')}`;
  return `<figure class="chart wide" id="chart-meter" ${dataSrc(ch.src)}>${chartHead(ctx, ch)}
<h4>${esc(ctx.k('whoTitle'))}</h4>
<ol class="who">${steps}</ol>
<div class="meter-grid">
<div><h4>${esc(ctx.k('criteriaTitle'))}</h4><ul class="crit">${crit}</ul></div>
<div><h4>${esc(ctx.k('levelsTitle'))}</h4><p class="lv-l">${esc(T(ch.scale.label))}</p><div class="levels" aria-hidden="true">${levels.join('')}</div><p class="runs"><b>${num(ch.runs)}</b> ${esc(ctx.k('runsWord'))}</p>
<h4>${esc(ctx.k('bandsTitle'))}</h4><p class="lv-l">${esc(T(ch.total.label))}</p>
<div class="plot" role="img" aria-label="${esc(alt)}"><svg class="band-bar" width="100%" height="16" aria-hidden="true">${bandSvg}</svg><div class="band-names" aria-hidden="true">${bandNames}</div>${axis(tickVals, ch.total.max, (v) => num(v), '')}</div>
<p class="lowc">${icon.warn}${esc(T(ch.lowConfidence.label))}</p></div>
</div>
<p class="note">${esc(T(ch.note))}</p>
${srcNote(ctx, ch.src)}</figure>`;
}

// --- Security: "How it is protected" and the Defence cards ---------------------------------------

const ST_KEY = { proven: 'stProven', partial: 'stPartial', not_built: 'stNotBuilt' };

/** Status of a defence as a badge: shape, word and (for what is not built) the stage it comes in. */
export function defBadge(ctx, d) {
  const stage = d.stage === undefined ? '' : ` · ${esc(ctx.k('stageWord'))} ${ctx.num(d.stage)}`;
  return `<span class="dbadge db-${esc(d.status)}">${icon[d.status]}${esc(ctx.k(ST_KEY[d.status]))}${stage}</span>`;
}

/** Short status text for the label over the shield in the 3D model. */
export function defStatusText(ctx, d) {
  return `${ctx.k(ST_KEY[d.status])}${d.stage === undefined ? '' : ` · ${ctx.k('stageWord')} ${ctx.num(d.stage)}`}`;
}

// Attack -> what is still open (when something is) -> defence -> proof, the same in the model's card
// and in the one-pager. The limit stands right under the attack so that it is read first: on a phone
// the card over the model shows only its first rows without scrolling.
function defFlow(ctx, d, h) {
  const { T } = ctx;
  const row = (cls, ic, key, text) =>
    `<div class="df ${cls}"><span class="df-k">${ic}${esc(ctx.k(key))}</span><p>${esc(text)}</p></div>`;
  return `<${h} class="df-threat" id="${h === 'h2' ? 'dc-title' : `def-${esc(d.id)}-h`}" tabindex="-1"><span class="df-k">${icon.bolt}${esc(ctx.k('secThreat'))}</span>${esc(T(d.threat))}</${h}>
${d.limit ? row('df-l', icon.warn, 'secLimit', T(d.limit)) : ''}
${row('df-d', icon.shield, 'secDefence', T(d.defence))}
${row('df-p', icon.check, 'secProof', T(d.proof))}`;
}

/** The fixed line of the Defence card: every status in it comes from an internal check. */
export function renderDefenceNote(ctx) {
  return esc(ctx.T(ctx.C.security.cardNote.text));
}

/** The body of the Defence card over the model (and over the flat diagram without WebGL). */
export function renderDefence(ctx, index) {
  const d = ctx.C.security.defences[index];
  if (!d) return '';
  return `<div class="dc-in" ${dataSrc(d.src)}><div class="dc-st">${defBadge(ctx, d)}</div>
${defFlow(ctx, d, 'h2')}
${srcNote(ctx, d.src)}</div>`;
}

// Which numbers of content.security.numbers stand together: the first is the headline of its tile.
const NUM_TILES = [
  [
    'checks_run',
    'checks_passed',
    'checks_partial',
    'checks_failed',
    'checks_not_built',
    'checks_not_applicable',
  ],
  ['findings_total', 'findings_high', 'findings_medium', 'findings_low', 'findings_info'],
  ['packages_audited', 'advisories_found'],
  ['tamper_attempts_tried', 'tamper_attempts_detected'],
  ['security_tests_run', 'security_tests_passed'],
];

// Results of a check, in the order of the stacked bars. Colour is never alone: stripes, a cross-hatch,
// a dashed ghost and a dotted outline repeat it, and every row carries its numbers as text.
const RESULTS = [
  ['pass', 'resPass', ''],
  ['partial', 'resPartial', ' fill="url(#rs-stripe)"'],
  ['fail', 'resFail', ' fill="url(#rs-cross)"'],
  ['notBuilt', 'resNotBuilt', ''],
  ['notApplicable', 'resNotApplicable', ''],
];
const RS_DEFS =
  '<svg class="defs" width="0" height="0" aria-hidden="true" focusable="false"><defs><pattern id="rs-stripe" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="rp-partial" width="6" height="6"/><rect class="rp-ink" width="2" height="6"/></pattern><pattern id="rs-cross" width="5" height="5" patternUnits="userSpaceOnUse"><rect class="rp-fail" width="5" height="5"/><path class="rp-x" d="M0 0L5 5M5 0L0 5"/></pattern></defs></svg>';

function chartSecurity(ctx) {
  const { T, num, C } = ctx;
  const areas = C.security.areas;
  const total = (a) => RESULTS.reduce((n, [id]) => n + a[id], 0);
  const max = Math.max(...areas.map(total));
  const H = 16;
  const rows = areas
    .map((a) => {
      const sum = total(a);
      const parts = RESULTS.filter(([id]) => a[id] > 0);
      let x = 0;
      let svg = '';
      parts.forEach(([id, key, fill], pi) => {
        const w = (a[id] / max) * 100;
        const last = pi === parts.length - 1;
        const tip = `${T(a.label)} · ${ctx.k(key)}: ${num(a[id])} ${ctx.k('of')} ${num(sum)}`;
        const cls = `rs rs-${id}`;
        svg += `<g class="mk" data-tip="${esc(tip)}"><rect class="hit" x="${pct(x)}" y="0" width="${pct(w)}" height="${H + 8}"/>`;
        // Outlined results (not built, not applicable) are one rounded ghost; filled ones get a rounded
        // data end only where the bar ends.
        const ghost = id === 'notBuilt' || id === 'notApplicable';
        svg += ghost
          ? `<rect class="${cls}" x="${pct(x)}" y="5" width="${pct(w)}" height="${H - 2}" rx="4"/>`
          : last
            ? `<rect class="${cls}"${fill} x="${pct(x)}" y="4" width="${pct(w)}" height="${H}" rx="4"/><rect class="${cls}"${fill} x="${pct(x)}" y="4" width="${pct(w / 2)}" height="${H}"/>`
            : `<rect class="${cls}"${fill} x="${pct(x)}" y="4" width="${pct(w)}" height="${H}"/>`;
        svg += '</g>';
        x += w;
        // 2 px surface gap between segments.
        if (!last) svg += `<line class="gap" x1="${pct(x)}" x2="${pct(x)}" y1="4" y2="${H + 4}"/>`;
      });
      const key = parts
        .map(
          ([id, k]) =>
            `<li><span class="rsw rsw-${id}" aria-hidden="true"></span><b>${num(a[id])}</b> ${esc(ctx.k(k))}</li>`,
        )
        .join('');
      return `<div class="grp sgrp" ${dataSrc(a.src)}><div class="grp-l"><span>${esc(T(a.label))}</span><span class="sg-t">${num(sum)} ${esc(ctx.plural(sum, 'unitChecks'))}</span></div><svg class="bars sbar" width="100%" height="${H + 8}" aria-hidden="true">${svg}</svg><ul class="skey">${key}</ul></div>`;
    })
    .join('');
  const alt = areas
    .map(
      (a) =>
        `${T(a.label)}: ${num(total(a))} — ${RESULTS.filter(([id]) => a[id] > 0)
          .map(([id, k]) => `${ctx.k(k)} ${num(a[id])}`)
          .join(', ')}`,
    )
    .join('; ');
  const table = tableDetails(
    ctx,
    [ctx.k('areaWord'), ...RESULTS.map(([, k]) => ctx.k(k)), ctx.k('total')],
    areas.map((a) => [T(a.label), ...RESULTS.map(([id]) => num(a[id])), num(total(a))]),
  );
  const src = areas[0].src;
  return `<figure class="chart wide" id="chart-security" ${dataSrc(src)}><figcaption class="ch-head"><div class="badges">${tagChip(ctx, 'measured')}</div><h3>${esc(ctx.k('secChartTitle'))}</h3><p class="ch-sub">${esc(ctx.k('secChartSub'))}</p></figcaption>
${RS_DEFS}
<div class="plot" role="img" aria-label="${esc(`${ctx.k('secChartTitle')}. ${alt}.`)}">${rows}</div>${table}
${srcNote(ctx, src)}</figure>`;
}

const SEV = {
  high: ['sevHigh', 'alert'],
  medium: ['sevMedium', 'warn'],
  low: ['sevLow', 'dot'],
  info: ['sevInfo', 'info'],
};

function sectionSecurity(ctx) {
  const { T, C, num } = ctx;
  const S = C.security;
  const byId = new Map(S.numbers.map((n) => [n.id, n]));
  const tiles = NUM_TILES.map((ids) => {
    const [main, ...parts] = ids.map((id) => byId.get(id));
    const li = parts
      .map(
        (n) =>
          `<li><b data-num="${esc(n.id)}">${num(n.value)}</b><span class="vh"> ${esc(ctx.plural(n.value, n.unit))}</span> <span>${esc(T(n.label))}</span></li>`,
      )
      .join('');
    const src = [main, ...parts].flatMap((n) => n.src);
    const uniq = src.filter((p, i) => src.findIndex((q) => q[0] === p[0] && q[1] === p[1]) === i);
    return `<div class="snum" role="listitem" ${dataSrc(uniq)}><p class="sn-v"><b data-num="${esc(main.id)}">${num(main.value)}</b> <small>${esc(ctx.plural(main.value, main.unit))}</small></p><div class="sn-b"><p class="sn-l">${esc(T(main.label))}</p><ul class="sn-parts">${li}</ul>${srcNote(ctx, uniq, 'src src-s')}</div></div>`;
  }).join('');
  const count = (st) => S.defences.filter((d) => d.status === st).length;
  const tally = ['proven', 'partial', 'not_built']
    .map(
      (st) =>
        `<li><span class="dbadge db-${st}">${icon[st]}${esc(ctx.k(ST_KEY[st]))}</span> <b>${num(count(st))}</b></li>`,
    )
    .join('');
  const label = (id) => T(C.nodes.find((n) => n.id === id).label);
  const cards = S.defences
    .map(
      (d, i) =>
        `<article class="dcard dcard-${esc(d.status)}" id="def-${esc(d.id)}" aria-labelledby="def-${esc(d.id)}-h" ${dataSrc(d.src)}><div class="dc-st"><span class="dc-n" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>${defBadge(ctx, d)}</div>
${defFlow(ctx, d, 'h4')}
<p class="dc-blocks"><span class="df-k">${esc(ctx.k('secBlocks'))}</span> ${d.nodeIds.map((id) => `<a href="#node-${esc(id)}">${esc(label(id))}</a>`).join(', ')}</p>
<div class="feat-foot">${srcNote(ctx, d.src, 'src src-s')}<button type="button" class="link-btn" data-defence="${i}" hidden>${esc(ctx.k('showOnModel'))}</button></div></article>`,
    )
    .join('');
  const opens = S.openItems
    .map((o) => {
      const [key, ic] = SEV[o.severity];
      return `<li class="op op-${esc(o.severity)}" ${dataSrc(o.src)}><span class="sev sev-${esc(o.severity)}"><span class="vh">${esc(ctx.k('severityWord'))}: </span>${icon[ic]}${esc(ctx.k(key))}</span><div><p>${esc(T(o.text))}</p><p class="op-when"><b>${esc(ctx.k('secWhen'))}:</b> ${esc(T(o.when))}</p>${srcNote(ctx, o.src, 'src src-s')}</div></li>`;
    })
    .join('');
  const rec = ctx.srcById.get('secCheck');
  return `<section class="sec" id="security" aria-labelledby="security-h" ${dataSrc(S.summary.src)}><div class="wrap">
<h2 id="security-h">${esc(ctx.k('secTitle'))}</h2>
<p class="sec-warn" ${dataSrc(S.disclaimer.src)}>${icon.info}<span>${esc(T(S.disclaimer.text))}</span></p>
<p class="lede sec-sum">${esc(T(S.summary.text))}</p>
<p class="sec-meta">${esc(ctx.k('secCheckedOn'))}: ${esc(ctx.date(S.checkedOn))} · ${esc(ctx.k('secTree'))}: ${esc(ctx.k('commit'))} <code>${esc(S.commit)}</code> · ${esc(ctx.k('secRecord'))}: <a href="#src-secCheck"><code>${esc(rec.path)}</code></a></p>
<h3 class="sec-h3">${esc(ctx.k('secNumbers'))}</h3>
<div class="snums" role="list">${tiles}</div>
<div class="charts">${chartSecurity(ctx)}</div>
<h3 class="sec-h3">${esc(ctx.k('secDefencesTitle'))}</h3><p class="sec-sub">${esc(ctx.k('secDefencesSub'))}</p>
<ul class="dtally">${tally}</ul>
<div class="dcards">${cards}</div>
<h3 class="sec-h3">${esc(ctx.k('secOpenTitle'))}</h3><p class="sec-sub">${esc(ctx.k('secOpenSub'))}</p>
<ul class="opens">${opens}</ul>
${srcNote(ctx, [...S.summary.src, ...S.disclaimer.src])}
</div></section>`;
}

/** Widths of the band names of the Tema-meter chart, as CSS (build.mjs adds it to the stylesheet). */
export function bandCss(content) {
  const ch = content.charts.find((c) => c.id === 'meter');
  const span = ch.total.max - ch.total.min;
  const widths = new Set(
    ch.bands.map((b, i) => {
      const end = ch.bands[i + 1] ? ch.bands[i + 1].from : ch.total.max;
      return Math.round(((end - b.from) / span) * 100);
    }),
  );
  return [...widths].map((w) => `.band-names span[data-w='${w}']{width:${w}%}`).join('\n');
}

const CHARTS = {
  speech: chartSpeech,
  time: chartTime,
  roadmap: chartRoadmap,
  data: chartData,
  quality: chartQuality,
  meter: chartMeter,
};

// --- Sections ------------------------------------------------------------------------------------

function kpiValue(ctx, kp) {
  const unit = kp.unit === 'min' ? ` <small>${esc(ctx.k('unitMin'))}</small>` : '';
  const of = kp.of ? `<small>/${ctx.num(kp.of)}</small>` : '';
  return `${ctx.num(kp.value)}${of}${unit}`;
}

function sectionWhat(ctx) {
  const { T, C } = ctx;
  return `<section class="sec what" id="what" aria-labelledby="what-h"><div class="wrap">
<h2 id="what-h" class="eyebrow">${esc(ctx.k('whatTitle'))}</h2>
<p class="lede" ${dataSrc(ctx.W.src)}>${esc(T(ctx.W.text))}</p>
${srcNote(ctx, ctx.W.src)}
<div class="kpis" role="list">${C.kpis
    .map(
      (kp) =>
        `<div class="kpi" role="listitem" ${dataSrc(kp.src)}><span class="kpi-v">${kpiValue(ctx, kp)}</span><span class="kpi-l">${esc(T(kp.label))}</span>${tagChip(ctx, kp.tag)}${srcNote(ctx, kp.src, 'src src-s')}</div>`,
    )
    .join('')}</div>
</div></section>`;
}

function sectionFeatures(ctx) {
  const { T, C } = ctx;
  const cards = C.features
    .map(
      (f, i) =>
        `<article class="feat" id="feat-${esc(f.id)}" ${dataSrc(f.src)}><div class="feat-top"><span class="feat-n" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>${statusChip(ctx, f.status)}</div>
<h3>${esc(T(f.title))}</h3><p class="hook">${esc(T(f.hook))}</p>
<div class="proof"><span class="df-k">${esc(ctx.k('proof'))}</span><p>${esc(T(f.proof))}</p></div>
<details class="more"><summary>${esc(ctx.k('details'))}</summary><p>${esc(T(f.text))}</p></details>
<div class="limit"><span class="df-k">${esc(ctx.k('limit'))}</span><p>${esc(T(f.limit))}</p></div>
<div class="feat-foot">${srcNote(ctx, f.src, 'src src-s')}<button type="button" class="link-btn" data-feature="${esc(f.id)}" hidden>${esc(ctx.k('showOnModel'))}</button></div></article>`,
    )
    .join('');
  return `<section class="sec" id="features" aria-labelledby="features-h"><div class="wrap">
<h2 id="features-h">${esc(ctx.k('secFeatures'))}</h2><p class="sec-sub">${esc(ctx.k('secFeaturesSub'))}</p>
<div class="feats">${cards}</div></div></section>`;
}

function sectionJourney(ctx) {
  const { T, C, num } = ctx;
  const steps = C.journey
    .map(
      (j) =>
        `<li id="step-${esc(j.id)}" ${dataSrc(j.src)}><span class="js-n">${num(j.n)}</span><div><div class="js-top"><b>${esc(T(j.title))}</b>${statusChip(ctx, j.status)}</div><p>${esc(T(j.caption))}</p><div class="js-foot">${srcNote(ctx, j.src, 'src src-s')}<button type="button" class="link-btn" data-step="${j.n - 1}" hidden>${esc(ctx.k('showOnModel'))}</button></div></div></li>`,
    )
    .join('');
  return `<section class="sec" id="journey" aria-labelledby="journey-h"><div class="wrap">
<h2 id="journey-h">${esc(ctx.k('secJourney'))}</h2><p class="sec-sub">${esc(ctx.k('secJourneySub'))}</p>
<ol class="jsteps">${steps}</ol></div></section>`;
}

function sectionCharts(ctx) {
  const charts = ctx.C.charts
    .map((ch) => CHARTS[ch.kind === 'groupedBar' ? 'speech' : ch.id](ctx, ch))
    .join('');
  return `<section class="sec" id="evidence" aria-labelledby="evidence-h"><div class="wrap">
<h2 id="evidence-h">${esc(ctx.k('secEvidence'))}</h2>
<div class="charts">${charts}</div></div></section>`;
}

function sectionPrinciples(ctx) {
  const { T, C } = ctx;
  const src = C.principles[0].src;
  return `<section class="sec dark" id="principles" aria-labelledby="principles-h"><div class="wrap">
<h2 id="principles-h">${esc(ctx.k('secPrinciples'))}</h2>
<ul class="princ">${C.principles.map((p) => `<li>${icon.check}<span>${esc(T(p.text))}</span></li>`).join('')}</ul>
${srcNote(ctx, src)}</div></section>`;
}

/** Plain list of every block, layer by layer: the screen-reader and keyboard twin of the 3D model. */
function sectionText(ctx) {
  const { T, C } = ctx;
  const layers = [...C.layers]
    .sort((a, b) => a.order - b.order)
    .map((l) => {
      const nodes = C.nodes
        .filter((n) => n.layer === l.id)
        .map(
          (n) =>
            `<li id="node-${esc(n.id)}" ${dataSrc(n.src)}><details><summary><span class="nd-l">${esc(T(n.label))}</span>${statusChip(ctx, n.status)}</summary>
<p class="nd-role">${esc(T(n.role))}</p><p>${esc(T(n.detail))}</p>
<p class="nd-meta">${esc(ctx.T(C.zones[n.zone].label))} · ${n.stage === null ? esc(ctx.k('noStage')) : `${esc(ctx.k('stageWord'))} ${ctx.num(n.stage)}`}</p>
<div class="js-foot">${srcNote(ctx, n.src, 'src src-s')}<button type="button" class="link-btn" data-node="${esc(n.id)}" hidden>${esc(ctx.k('showOnModel'))}</button></div></details></li>`,
        )
        .join('');
      return `<div class="tl"><h3>${esc(T(l.label))}<span>${esc(T(l.sub))}</span></h3><ul class="nodes">${nodes}</ul></div>`;
    })
    .join('');
  // The Defence mode of the model as text: each attack, its status and the blocks it concerns.
  const label = (id) => T(C.nodes.find((n) => n.id === id).label);
  const defs = C.security.defences
    .map(
      (d, i) =>
        `<li ${dataSrc(d.src)}><details><summary><span class="nd-l">${esc(T(d.threat))}</span>${defBadge(ctx, d)}</summary>
<p class="nd-role">${esc(T(d.defence))}</p>
<p class="nd-meta">${esc(ctx.k('secBlocks'))}: ${d.nodeIds.map((id) => `<a href="#node-${esc(id)}">${esc(label(id))}</a>`).join(', ')} · <a href="#def-${esc(d.id)}">${esc(ctx.k('secProof'))}</a></p>
<div class="js-foot">${srcNote(ctx, d.src, 'src src-s')}<button type="button" class="link-btn" data-defence="${i}" hidden>${esc(ctx.k('showOnModel'))}</button></div></details></li>`,
    )
    .join('');
  const defence = `<div class="tl tl-def"><h3>${esc(ctx.k('secTextTitle'))}<span>${esc(ctx.k('secTextSub'))}</span></h3><ul class="nodes">${defs}</ul></div>`;
  return `<section class="sec" id="text-version" aria-labelledby="text-h"><div class="wrap">
<h2 id="text-h">${esc(ctx.k('textVersion'))}</h2><p class="sec-sub">${esc(ctx.k('textVersionSub'))}</p>
<div class="tlayers" aria-label="${esc(ctx.k('ariaNodeList'))}">${layers}${defence}</div></div></section>`;
}

function sectionSources(ctx) {
  const items = ctx.C.sources
    .map((s) => {
      const where = s.url
        ? `<a href="${esc(s.url)}" rel="noopener noreferrer" target="_blank">${esc(s.url.replace(/^https:\/\//, ''))}</a>`
        : s.commit
          ? `<code>${esc(ctx.k('commit'))} ${esc(s.commit)}</code>`
          : `<code>${esc(s.path)}</code>`;
      const via = s.via ? ` · ${esc(ctx.k('via'))} <code>${esc(s.via)}</code>` : '';
      const m = /^(checked )?(\d{4}-\d{2}-\d{2})$/.exec(s.date);
      const when = m ? `${m[1] ? `${ctx.k('checked')} ` : ''}${ctx.date(m[2])}` : s.date;
      return `<li id="src-${esc(s.id)}"><b lang="en">${esc(s.title)}</b><span>${where} · ${esc(when)}${via}</span></li>`;
    })
    .join('');
  return `<section class="sec" id="sources" aria-labelledby="sources-h" data-meta><div class="wrap">
<h2 id="sources-h">${esc(ctx.k('secSources'))}</h2><p class="sec-sub">${esc(ctx.k('secSourcesSub'))}</p>
<ol class="srcs">${items}</ol></div></section>`;
}

export function brandLockup(ctx, logo, cls) {
  if (!ctx.brand) return '';
  const size = logo.size ? ` width="${logo.size.w}" height="${logo.size.h}"` : '';
  return `<span class="cb ${cls}"><span class="cb-by" data-k="brandPoweredBy">${esc(ctx.k('brandPoweredBy'))}</span><img src="${logo.src}" alt="${esc(ctx.brand.name)}"${size}></span>`;
}

function footer(ctx) {
  const d = ctx.builtOn.split('-').reverse().join('.');
  return `<footer class="foot"><div class="wrap">
<p>${esc(ctx.k('foot'))}</p>
<p><b>${esc(ctx.k('fictional'))}</b></p>
<p class="meta" data-meta>${esc(ctx.k('footCommit'))} ${esc(ctx.k('builtOn'))}: ${esc(d)}.</p>
${ctx.brand ? `<div class="cb-foot"><span class="mark">TEMA</span>${brandLockup(ctx, ctx.brand.onLight, 'cb-light')}</div>` : ''}
</div></footer>`;
}

/** The one-pager below the 3D model. */
export function renderMain(ctx) {
  return [
    sectionWhat(ctx),
    sectionFeatures(ctx),
    sectionSecurity(ctx),
    sectionJourney(ctx),
    sectionCharts(ctx),
    sectionPrinciples(ctx),
    sectionText(ctx),
    sectionSources(ctx),
    footer(ctx),
  ].join('\n');
}

// --- Node details (the side sheet) ---------------------------------------------------------------

export function renderSheet(ctx, id) {
  const { T, C } = ctx;
  const n = C.nodes.find((x) => x.id === id);
  if (!n) return '';
  const layer = C.layers.find((l) => l.id === n.layer);
  const st = C.statuses[n.status];
  const label = (nid) => T(C.nodes.find((x) => x.id === nid)?.label || []);
  const links = C.edges
    .filter((e) => e.from === id || e.to === id)
    .map((e) => {
      const out = e.from === id;
      const other = out ? e.to : e.from;
      return `<li class="ek-${esc(e.kind)}"><button type="button" class="link-btn" data-node="${esc(other)}">${out ? '→' : '←'} ${esc(label(other))}</button><span>${esc(T(e.label))}</span></li>`;
    })
    .join('');
  const stage = n.stage === null ? ctx.k('noStage') : `${ctx.k('stageWord')} ${ctx.num(n.stage)}`;
  return `<div class="sh-body" ${dataSrc(n.src)}>
<div class="sh-top">${statusChip(ctx, n.status)}<span class="sh-layer">${esc(ctx.k('layerWord'))}: ${esc(T(layer.label))}</span></div>
<h2 id="sheet-title" tabindex="-1">${esc(T(n.label))}</h2>
<p class="sh-role">${esc(T(n.role))}</p>
<dl class="sh-meta"><div><dt>${esc(ctx.k('statusWord'))}</dt><dd>${esc(T(st.label))} — ${esc(T(st.sub))}</dd></div><div><dt>${esc(ctx.k('zoneWord'))}</dt><dd>${esc(T(C.zones[n.zone].label))}</dd></div><div><dt>${esc(ctx.k('stageWord'))}</dt><dd>${esc(stage)}</dd></div></dl>
<p class="sh-detail">${esc(T(n.detail))}</p>
${links ? `<h3>${esc(ctx.k('connections'))}</h3><ul class="sh-links">${links}</ul>` : ''}
${srcNote(ctx, n.src)}</div>`;
}

// --- Flat diagram (no WebGL, no JavaScript) ------------------------------------------------------

function wrapWords(text, max) {
  const lines = [];
  let line = '';
  for (const w of text.split(' ')) {
    if (line && `${line} ${w}`.length > max) {
      lines.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  if (lines.length > 2)
    return [
      lines[0],
      `${lines
        .slice(1)
        .join(' ')
        .slice(0, max - 1)}…`,
    ];
  return lines;
}

/** The same layers and blocks as the 3D model, as one portrait SVG; blocks link to the text version. */
export function renderFallback(ctx) {
  const { T, C } = ctx;
  const W = 400;
  let y = 8;
  let body = '';
  for (const l of [...C.layers].sort((a, b) => a.order - b.order)) {
    const nodes = C.nodes.filter((n) => n.layer === l.id);
    body += `<text class="fb-layer" x="10" y="${y + 16}">${esc(T(l.label).toUpperCase())}</text>`;
    y += 26;
    nodes.forEach((n, i) => {
      const x = i % 2 === 0 ? 10 : 205;
      const ny = y + Math.floor(i / 2) * 64;
      const lines = wrapWords(T(n.label), 24);
      const abroad = n.zone === 'abroad';
      body += `<a href="#node-${esc(n.id)}" data-node="${esc(n.id)}"><rect class="fb-n fb-${esc(n.status)}${abroad ? ' fb-abroad' : ''}" x="${x}" y="${ny}" width="185" height="56" rx="8"/>`;
      lines.forEach((ln, li) => {
        body += `<text class="fb-t" x="${x + 12}" y="${ny + 20 + li * 15}">${esc(ln)}</text>`;
      });
      body += `<text class="fb-s" x="${x + 12}" y="${ny + 48}">${esc(T(C.statuses[n.status].label))}${abroad ? ` · ${esc(T(C.zones.abroad.label))}` : ''}</text></a>`;
    });
    y += Math.ceil(nodes.length / 2) * 64 + 10;
  }
  return `<svg class="fallback-svg" viewBox="0 0 ${W} ${y}" width="100%" role="img" aria-label="${esc(ctx.k('ariaModel'))}">${body}</svg>`;
}

// --- Hero (static markup; app.js updates [data-k] texts on a language switch) --------------------

const dk = (ctx, key, tag = 'span', attrs = '') =>
  `<${tag} data-k="${key}"${attrs}>${esc(ctx.k(key))}</${tag}>`;

export function renderLegend(ctx) {
  const st = ['built', 'building', 'planned']
    .map(
      (s) =>
        `<li><span class="blk blk-${s}" aria-hidden="true"></span><span><b>${esc(ctx.T(ctx.C.statuses[s].label))}</b> <small>${esc(ctx.T(ctx.C.statuses[s].sub))}</small></span></li>`,
    )
    .join('');
  const ek = [
    ['journey', 'edgeJourney'],
    ['audit', 'edgeAudit'],
    ['border', 'edgeBorder'],
    ['never', 'edgeNever'],
    ['data', 'edgeData'],
  ]
    .map(([kind, key]) => `<li><span class="ln ln-${kind}" aria-hidden="true"></span>${esc(ctx.k(key))}</li>`)
    .join('');
  return `<div class="lg-sec" data-src="roadmap"><h2 class="lg-h">${esc(ctx.k('legendStatus'))}</h2><ul>${st}</ul></div><div class="lg-sec"><h2 class="lg-h">${esc(ctx.k('legendEdges'))}</h2><ul>${ek}</ul></div><p class="lg-note">${esc(ctx.k('zoneNote'))}</p>`;
}

export function renderHero(ctx) {
  const langBtns = ['ru', 'kk', 'en']
    .map(
      (l) =>
        `<button type="button" data-lang="${l}" aria-pressed="${l === ctx.lang}">${l.toUpperCase()}</button>`,
    )
    .join('');
  const top = ctx.brand
    ? `<div class="brandline"><span class="mark">TEMA</span><span class="cb-rule" aria-hidden="true"></span>${brandLockup(ctx, ctx.brand.onDark, 'cb-dark')}</div>`
    : '<span class="mark">TEMA</span>';
  return `<header class="topbar"><a class="skip" href="#text-version" data-k="skipToContent">${esc(ctx.k('skipToContent'))}</a>${top}<div class="langs" role="group" aria-label="${esc(ctx.k('ariaLangs'))}" data-ka="ariaLangs">${langBtns}</div></header>
<div class="kk-note" id="kk-note"${ctx.lang === 'kk' ? '' : ' hidden'}>${esc(ctx.T(ctx.C.ui.kkDraft) || ctx.C.ui.kkDraft[2])}</div>
<section class="hero" id="model" aria-labelledby="hero-h">
<div class="stage" id="stage"><canvas id="scene" role="img" aria-label="${esc(ctx.k('ariaModel'))}" data-ka="ariaModel"></canvas><div class="labels" id="labels" aria-hidden="true"></div></div>
<div class="hero-copy"><p class="kicker">${dk(ctx, 'kicker')}</p><h1 id="hero-h" data-k="h1">${esc(ctx.k('h1'))}</h1><p class="sub" data-k="sub">${esc(ctx.k('sub'))}</p><p class="asof" data-meta>${dk(ctx, 'asOf')}</p></div>
<div class="fallback" id="fallback" hidden><p class="fb-msg" data-k="noWebgl">${esc(ctx.k('noWebgl'))}</p><div id="fallback-svg"></div></div>
<noscript><div class="fallback"><p class="fb-msg">${esc(ctx.k('noScript'))}</p>${renderFallback(ctx)}</div></noscript>
<div class="hud" id="hud">
<div class="legend-box"><div id="legend">${renderLegend(ctx)}</div><p class="hint" id="hint">${dk(ctx, 'dragHint')}</p></div>
<div class="journey-card" id="jcard" hidden aria-live="polite"><div class="jc-top"><span class="jc-step" id="jc-step"></span><button type="button" class="icon-btn" id="jc-close" data-ka="exitJourney" aria-label="${esc(ctx.k('exitJourney'))}">${icon.cross}</button></div><h2 class="jc-title" id="jc-title"></h2><p class="jc-cap" id="jc-cap"></p><div class="jc-src" id="jc-src"></div>
<div class="jc-ctrl" role="group" aria-label="${esc(ctx.k('ariaJourney'))}" data-ka="ariaJourney"><button type="button" class="icon-btn" id="jc-prev" data-ka="prev" aria-label="${esc(ctx.k('prev'))}"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button type="button" class="icon-btn" id="jc-play" data-ka="pause" aria-label="${esc(ctx.k('pause'))}"></button><button type="button" class="icon-btn" id="jc-next" data-ka="next" aria-label="${esc(ctx.k('next'))}"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button><div class="jc-dots" id="jc-dots" aria-hidden="true"></div></div></div>
<div class="journey-card defence-card" id="dcard" hidden><div class="jc-top"><div class="dc-head"><span class="jc-step" id="dc-step" aria-live="polite"></span><p class="dc-note" id="dc-note" ${dataSrc(ctx.C.security.cardNote.src)}>${renderDefenceNote(ctx)}</p></div><button type="button" class="icon-btn" id="dc-close" data-ka="exitDefence" aria-label="${esc(ctx.k('exitDefence'))}">${icon.cross}</button></div><div class="dc-scroll"><div class="dc-body" id="dc-body" aria-live="polite"></div><button type="button" class="dc-more" id="dc-more" hidden>${dk(ctx, 'moreBelow')}<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
<div class="jc-ctrl" role="group" aria-label="${esc(ctx.k('ariaDefence'))}" data-ka="ariaDefence"><button type="button" class="icon-btn" id="dc-prev" data-ka="prevDefence" aria-label="${esc(ctx.k('prevDefence'))}"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button type="button" class="icon-btn" id="dc-play" data-ka="playDefence" aria-label="${esc(ctx.k('playDefence'))}"></button><button type="button" class="icon-btn" id="dc-next" data-ka="nextDefence" aria-label="${esc(ctx.k('nextDefence'))}"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button><div class="jc-dots dc-dots" id="dc-dots" aria-hidden="true"></div></div></div>
<div class="controls" id="controls"><button type="button" class="btn-play" id="play"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3l8 5-8 5z" fill="currentColor"/></svg><span class="lb-long" data-k="play">${esc(ctx.k('play'))}</span><span class="lb-short" data-k="playShort" aria-hidden="true">${esc(ctx.k('playShort'))}</span></button><button type="button" class="btn-ghost btn-defence" id="defence-btn">${icon.shield}${dk(ctx, 'defence')}</button><button type="button" class="btn-ghost" id="view-btn" data-ka="view" aria-label="${esc(ctx.k('view'))}" aria-expanded="false" aria-controls="view-panel"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5l6-3 6 3-6 3zM2 8.5l6 3 6-3M2 11.5l6 3 6-3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg><span class="lb-view" data-k="view">${esc(ctx.k('view'))}</span></button><button type="button" class="icon-btn btn-ghost" id="reset" data-ka="resetView" aria-label="${esc(ctx.k('resetView'))}"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.5-3.6M3 2.5v3h3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
<div class="view-panel" id="view-panel" hidden><div class="vp-sec"><h2 class="lg-h" data-k="layers">${esc(ctx.k('layers'))}</h2><div class="chips" id="layer-chips"></div></div><div class="vp-sec"><h2 class="lg-h" data-k="filterStatus">${esc(ctx.k('filterStatus'))}</h2><div class="chips" id="status-chips"></div></div><div class="vp-sec"><div class="chips" id="toggle-chips"></div></div></div>
<a class="cue" href="#what"><span data-k="scrollCue">${esc(ctx.k('scrollCue'))}</span><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M4 9l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></a>
</div>
<aside class="sheet" id="sheet" role="dialog" aria-modal="false" aria-labelledby="sheet-title" hidden><button type="button" class="icon-btn sh-close" id="sheet-close" data-ka="close" aria-label="${esc(ctx.k('close'))}">${icon.cross}</button><div id="sheet-body"></div></aside>
</section>`;
}
