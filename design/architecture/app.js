// Browser entry of the architecture page: language switch, the 3D model, the journey, the node sheet,
// the view panel, chart tooltips and the links from the one-pager to the model. The page is fully
// rendered by build.mjs (Russian by default); this file re-renders it with the same functions from
// page.js when the reader picks another language.

import * as content from './content.js';
import { makeCtx, renderFallback, renderLegend, renderMain, renderSheet, srcNote } from './page.js';
import { strings, what } from './strings.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const LANG_KEY = 'tema.lang';
const LANG_TAG = { en: 'en', ru: 'ru', kk: 'kk' };
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const builtOn = document.documentElement.dataset.built || '';
const C = content;

// --- Language --------------------------------------------------------------------------------------

function storedLang() {
  const q = new URLSearchParams(window.location.search).get('lang');
  if (q && LANG_TAG[q]) return q;
  try {
    const s = window.localStorage.getItem(LANG_KEY);
    if (s && LANG_TAG[s]) return s;
  } catch {
    // Storage can be blocked; the page then opens in Russian.
  }
  return C.meta.defaultLang;
}

let lang = document.documentElement.lang || C.meta.defaultLang;
let ctx = makeCtx({ content: C, strings, what, lang, builtOn });

const hero = $('#model');
const main = $('#main');
const sheet = $('#sheet');
const sheetBody = $('#sheet-body');
const jcard = $('#jcard');
const viewBtn = $('#view-btn');
const viewPanel = $('#view-panel');
const hint = $('#hint');

let scene = null;
let selected = null;
let heroVisible = true;

/** On phones the hero text and the legend step aside while a card or the sheet is open. */
function syncBusy() {
  hero.classList.toggle('busy', !sheet.hidden || !jcard.hidden);
}

/**
 * The part of the stage that no text or panel covers, as fractions of the stage. The 3D model is
 * framed inside it (scene.js, view offset).
 */
function safeArea() {
  const st = $('#stage').getBoundingClientRect();
  const W = st.width || 1;
  const H = st.height || 1;
  const wide = W >= 900;
  const box = (el) => (el && !el.hidden && el.getClientRects().length ? el.getBoundingClientRect() : null);
  const copy = box($('.hero-copy'));
  const controls = box($('#controls'));
  const legend = box($('#legend'));
  const hintBox = box(hint);
  const card = box(jcard);
  const sh = box(sheet);
  const busy = hero.classList.contains('busy');
  let x0 = 0.02 * W;
  let x1 = 0.98 * W;
  let y0 = 0.08 * H;
  let y1 = (controls ? controls.top - st.top : H) - 10;
  if (wide) {
    x0 = Math.max(0.26 * W, card ? card.right - st.left + 12 : 0);
    if (sh) x1 = sh.left - st.left - 12;
    else if (legend) x1 = W - 0.4 * legend.width;
    y0 = 0.1 * H;
  } else {
    const top = $('.topbar').getBoundingClientRect().bottom - st.top;
    y0 = busy || !copy ? top + 4 : copy.bottom - st.top + 6;
    for (const b of [busy ? null : legend, busy ? null : hintBox, card, sh]) {
      if (b && b.height > 0) y1 = Math.min(y1, b.top - st.top - 6);
    }
  }
  // Boxes the labels keep clear of, in stage pixels: the text over the model (each line block as
  // tight as its text), the legend and the buttons. On a phone the text and the legend are hidden
  // while a panel is open.
  const rel = (b) => ({ l: b.left - st.left, t: b.top - st.top, r: b.right - st.left, b: b.bottom - st.top });
  const textBox = (el) => {
    if (!el.getClientRects().length) return null;
    const range = document.createRange();
    range.selectNodeContents(el);
    const b = range.getBoundingClientRect();
    return b.width > 0 ? b : null;
  };
  const copyText = copy ? [...$('.hero-copy').children].map(textBox) : [];
  const avoid = (wide || !busy ? [...copyText, box($('.legend-box')), controls] : [controls])
    .filter(Boolean)
    .map(rel);
  return { x0: x0 / W, y0: y0 / H, x1: x1 / W, y1: y1 / H, avoid };
}

function applyLanguage(next, { rerender = true } = {}) {
  lang = next;
  ctx = makeCtx({ content: C, strings, what, lang, builtOn });
  const html = document.documentElement;
  html.lang = LANG_TAG[lang];
  html.dir = 'ltr';
  document.title = ctx.k('docTitle');
  for (const el of $$('[data-k]')) el.textContent = ctx.k(el.dataset.k);
  for (const el of $$('[data-ka]')) el.setAttribute('aria-label', ctx.k(el.dataset.ka));
  for (const b of $$('.langs [data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  $('#kk-note').hidden = lang !== 'kk';
  if (rerender) {
    $('#legend').innerHTML = renderLegend(ctx);
    // The co-brand lockup in the footer is not part of the re-rendered text: keep the built node.
    const cbFoot = $('.cb-foot', main);
    main.innerHTML = renderMain(ctx);
    if (cbFoot) $('.foot .wrap', main).appendChild(cbFoot);
    if (!$('#fallback').hidden) $('#fallback-svg').innerHTML = renderFallback(ctx);
  }
  buildViewPanel();
  revealModelLinks();
  syncPlayButton();
  if (selected) openSheet(selected, { focus: false });
  if (journey.index !== null) showStep(journey.index, { move: false });
  else if (focusFeature) showFeature(focusFeature, { move: false });
  if (scene) {
    scene.setLanguage({
      nodeText: (id) => ctx.T(C.nodes.find((n) => n.id === id).label),
      layerText: (id) => ctx.T(C.layers.find((l) => l.id === id).label),
      kz: ctx.k('kzPlatform'),
      abroad: ctx.T(C.zones.abroad.label),
    });
    // The text over the model changes height with the language.
    scene.refit();
  }
}

function setLanguage(next) {
  if (!LANG_TAG[next] || next === lang) return;
  try {
    window.localStorage.setItem(LANG_KEY, next);
  } catch {
    // Not stored; the choice still applies to this visit.
  }
  applyLanguage(next);
}

// --- View panel ---------------------------------------------------------------------------------

const view = {
  hidden: new Set(),
  status: null,
  toggles: { rotate: !reducedMotion, spread: false, labels: true, audit: true, border: true },
};
const TOGGLE_KEYS = {
  rotate: 'rotate',
  spread: 'spread',
  labels: 'labels',
  audit: 'showAudit',
  border: 'showBorder',
};

function chip(label, pressed, data) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.setAttribute('aria-pressed', String(pressed));
  Object.assign(b.dataset, data);
  return b;
}

function buildViewPanel() {
  const layers = $('#layer-chips');
  layers.replaceChildren(
    ...[...C.layers]
      .sort((a, b) => a.order - b.order)
      .map((l) => chip(ctx.T(l.label), !view.hidden.has(l.id), { layer: l.id })),
  );
  const status = $('#status-chips');
  status.replaceChildren(
    chip(ctx.k('filterAll'), view.status === null, { status: '' }),
    ...['built', 'building', 'planned'].map((s) =>
      chip(ctx.T(C.statuses[s].label), view.status === s, { status: s }),
    ),
  );
  const toggles = $('#toggle-chips');
  toggles.replaceChildren(
    ...Object.entries(TOGGLE_KEYS)
      .filter(([name]) => !(name === 'rotate' && reducedMotion))
      .map(([name, key]) => chip(ctx.k(key), view.toggles[name], { toggle: name })),
  );
  let legend = $('.vp-legend', viewPanel);
  if (!legend) {
    legend = document.createElement('div');
    legend.className = 'vp-legend';
    viewPanel.appendChild(legend);
  }
  legend.innerHTML = renderLegend(ctx);
}

viewPanel.addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b || !scene) return;
  if (b.dataset.layer) {
    const id = b.dataset.layer;
    const on = view.hidden.has(id);
    if (on) view.hidden.delete(id);
    else view.hidden.add(id);
    b.setAttribute('aria-pressed', String(on));
    scene.setLayer(id, on);
  } else if (b.dataset.status !== undefined) {
    view.status = b.dataset.status || null;
    for (const x of $$('#status-chips button')) x.setAttribute('aria-pressed', String(x === b));
    scene.setStatus(view.status);
  } else if (b.dataset.toggle) {
    const name = b.dataset.toggle;
    view.toggles[name] = !view.toggles[name];
    b.setAttribute('aria-pressed', String(view.toggles[name]));
    scene.setToggle(name, view.toggles[name]);
  }
});

function setViewPanel(open) {
  viewPanel.hidden = !open;
  viewBtn.setAttribute('aria-expanded', String(open));
  if (open) closeJourney();
}

viewBtn.addEventListener('click', () => setViewPanel(viewPanel.hidden));

// --- Node sheet -----------------------------------------------------------------------------------

function openSheet(id, { focus = true } = {}) {
  selected = id;
  sheetBody.innerHTML = renderSheet(ctx, id);
  sheet.hidden = false;
  hero.classList.add('sheet-open');
  syncBusy();
  if (focus) $('#sheet-title')?.focus({ preventScroll: true });
}

function closeSheet() {
  if (!selected && sheet.hidden) return;
  selected = null;
  sheet.hidden = true;
  hero.classList.remove('sheet-open');
  syncBusy();
  scene?.select(null);
}

function selectNode(id) {
  if (!id) {
    closeSheet();
    return;
  }
  stopJourneyUi();
  setViewPanel(false);
  openSheet(id);
  scene?.select(id);
}

$('#sheet-close').addEventListener('click', () => {
  closeSheet();
});

// --- Journey ----------------------------------------------------------------------------------------

const journey = { index: null, playing: false, timer: 0 };
const STEP_MS = 7000;
let focusFeature = null;

const playIcon =
  '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3l8 5-8 5z" fill="currentColor"/></svg>';
const pauseIcon =
  '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3h2v10H5zM9 3h2v10H9z" fill="currentColor"/></svg>';

function syncPlayButton() {
  const b = $('#jc-play');
  b.innerHTML = journey.playing ? pauseIcon : playIcon;
  b.dataset.ka = journey.playing ? 'pause' : 'play';
  b.setAttribute('aria-label', ctx.k(b.dataset.ka));
  const atEnd = journey.index === C.journey.length - 1;
  const n = $('#jc-next');
  n.dataset.ka = atEnd ? 'restart' : 'next';
  n.setAttribute('aria-label', ctx.k(n.dataset.ka));
}

function schedule() {
  clearTimeout(journey.timer);
  if (!journey.playing || document.hidden) return;
  journey.timer = setTimeout(() => {
    if (journey.index < C.journey.length - 1) showStep(journey.index + 1);
    else {
      journey.playing = false;
      syncPlayButton();
    }
  }, STEP_MS);
}

function showStep(i, { move = true } = {}) {
  const s = C.journey[i];
  journey.index = i;
  focusFeature = null;
  jcard.hidden = false;
  syncBusy();
  $('.jc-ctrl', jcard).hidden = false;
  $('#jc-step').textContent =
    `${ctx.k('step')} ${ctx.num(i + 1)} ${ctx.k('of')} ${ctx.num(C.journey.length)}`;
  $('#jc-title').textContent = ctx.T(s.title);
  $('#jc-cap').textContent = ctx.T(s.caption);
  $('#jc-src').innerHTML = srcNote(ctx, s.src);
  $('#jc-dots').replaceChildren(
    ...C.journey.map((_, k) => {
      const d = document.createElement('span');
      if (k <= i) d.className = 'on';
      return d;
    }),
  );
  syncPlayButton();
  if (move) scene?.step(i);
  schedule();
}

function startJourney(i = 0, play = !reducedMotion) {
  closeSheet();
  setViewPanel(false);
  journey.playing = play;
  showStep(i);
}

/** Hides the journey card without moving the camera (a block was picked meanwhile). */
function stopJourneyUi() {
  clearTimeout(journey.timer);
  journey.index = null;
  journey.playing = false;
  focusFeature = null;
  jcard.hidden = true;
  syncBusy();
}

function closeJourney() {
  if (journey.index === null && !focusFeature) return;
  const wasFeature = focusFeature;
  stopJourneyUi();
  if (wasFeature) scene?.focus(null);
  else scene?.step(null);
}

$('#play').addEventListener('click', () => startJourney(0));
$('#jc-close').addEventListener('click', closeJourney);
$('#jc-prev').addEventListener('click', () => {
  if (journey.index > 0) showStep(journey.index - 1);
});
$('#jc-next').addEventListener('click', () => {
  if (journey.index === null) return;
  if (journey.index < C.journey.length - 1) showStep(journey.index + 1);
  else showStep(0);
});
$('#jc-play').addEventListener('click', () => {
  if (journey.index === null) return;
  journey.playing = !journey.playing;
  if (journey.playing && journey.index === C.journey.length - 1) {
    showStep(0);
    return;
  }
  syncPlayButton();
  schedule();
});
document.addEventListener('visibilitychange', schedule);

// A feature from the one-pager, shown on the model with the same card (without step controls).
function showFeature(id, { move = true } = {}) {
  const f = C.features.find((x) => x.id === id);
  if (!f) return;
  clearTimeout(journey.timer);
  journey.index = null;
  journey.playing = false;
  focusFeature = id;
  jcard.hidden = false;
  syncBusy();
  $('.jc-ctrl', jcard).hidden = true;
  $('#jc-step').textContent = String(C.features.indexOf(f) + 1).padStart(2, '0');
  $('#jc-title').textContent = ctx.T(f.title);
  $('#jc-cap').textContent = ctx.T(f.hook);
  $('#jc-src').innerHTML = srcNote(ctx, f.src);
  if (move) scene?.focus(f.nodes);
}

// --- Links from the one-pager to the model --------------------------------------------------------

function revealModelLinks() {
  if (!scene) return;
  for (const b of $$('.link-btn[hidden]')) b.hidden = false;
}

function toModel() {
  hero.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
}

document.addEventListener('click', (ev) => {
  const lb = ev.target.closest('[data-lang]');
  if (lb) {
    setLanguage(lb.dataset.lang);
    return;
  }
  const b = ev.target.closest('.link-btn');
  if (!b || !scene) return;
  if (b.dataset.node) {
    if (!hero.contains(b)) toModel();
    selectNode(b.dataset.node);
  } else if (b.dataset.step !== undefined) {
    toModel();
    startJourney(Number(b.dataset.step), false);
  } else if (b.dataset.feature) {
    toModel();
    closeSheet();
    setViewPanel(false);
    showFeature(b.dataset.feature);
  }
});

$('#reset').addEventListener('click', () => {
  closeSheet();
  stopJourneyUi();
  scene?.resetView();
});

// --- Keyboard ----------------------------------------------------------------------------------------

document.addEventListener('keydown', (ev) => {
  if (ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey) return;
  const t = ev.target;
  if (t.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  if (ev.key === 'Escape') {
    if (!sheet.hidden) closeSheet();
    else if (!viewPanel.hidden) setViewPanel(false);
    else closeJourney();
    return;
  }
  if (journey.index === null || !heroVisible) return;
  if (ev.key === 'ArrowRight') {
    ev.preventDefault();
    $('#jc-next').click();
  } else if (ev.key === 'ArrowLeft') {
    ev.preventDefault();
    $('#jc-prev').click();
  } else if (ev.key === ' ' && !t.closest?.('button, a, summary')) {
    ev.preventDefault();
    $('#jc-play').click();
  }
});

// --- Chart tooltips (hover and keyboard focus; the tables carry the same values) ---------------------

const tip = document.createElement('div');
tip.className = 'tip';
tip.hidden = true;
tip.setAttribute('role', 'tooltip');
document.body.appendChild(tip);

function showTip(el) {
  tip.textContent = el.dataset.tip;
  tip.hidden = false;
  const r = el.getBoundingClientRect();
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  const x = Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2));
  const y = r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8;
  tip.style.left = `${Math.round(x)}px`;
  tip.style.top = `${Math.round(y)}px`;
}
const hideTip = () => {
  tip.hidden = true;
};
document.addEventListener('pointerover', (ev) => {
  const el = ev.target.closest?.('[data-tip]');
  if (el) showTip(el);
  else hideTip();
});
document.addEventListener('focusin', (ev) => {
  const el = ev.target.closest?.('[data-tip]');
  if (el) showTip(el);
  else hideTip();
});
document.addEventListener('focusout', hideTip);
window.addEventListener('scroll', hideTip, { passive: true });

// "Show as a table" / "Show as a chart" on the table toggles.
document.addEventListener(
  'toggle',
  (ev) => {
    const d = ev.target;
    if (d.classList?.contains('tbl')) $('summary', d).textContent = ctx.k(d.open ? 'hideTable' : 'showTable');
  },
  true,
);

// --- 3D model ------------------------------------------------------------------------------------------

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

function showFallback() {
  $('#fallback-svg').innerHTML = renderFallback(ctx);
  $('#fallback').hidden = false;
  $('#stage').hidden = true;
  for (const id of ['legend', 'controls', 'hint', 'view-panel', 'jcard']) $(`#${id}`).hidden = true;
}

async function startScene() {
  if (!webglAvailable()) {
    showFallback();
    return;
  }
  try {
    const { createScene } = await import('./scene.js');
    scene = createScene({
      canvas: $('#scene'),
      stage: $('#stage'),
      labelsEl: $('#labels'),
      content: C,
      reducedMotion,
      getSafeArea: safeArea,
      onSelect: selectNode,
      onAutoRotate: (on) => {
        view.toggles.rotate = on;
        const b = $('#toggle-chips [data-toggle="rotate"]');
        if (b) b.setAttribute('aria-pressed', String(on));
      },
    });
  } catch (err) {
    console.warn('3D model unavailable:', err);
    scene = null;
    showFallback();
    return;
  }
  scene.setLanguage({
    nodeText: (id) => ctx.T(C.nodes.find((n) => n.id === id).label),
    layerText: (id) => ctx.T(C.layers.find((l) => l.id === id).label),
    kz: ctx.k('kzPlatform'),
    abroad: ctx.T(C.zones.abroad.label),
  });
  revealModelLinks();
  // Fonts arrive after the first frame; measure the labels again once they are in.
  document.fonts?.ready.then(() =>
    scene?.setLanguage({
      nodeText: (id) => ctx.T(C.nodes.find((n) => n.id === id).label),
      layerText: (id) => ctx.T(C.layers.find((l) => l.id === id).label),
      kz: ctx.k('kzPlatform'),
      abroad: ctx.T(C.zones.abroad.label),
    }),
  );
  $('#stage').addEventListener('pointerdown', () => hint.classList.add('used'), { once: true });
  window.addEventListener('pagehide', (ev) => {
    if (!ev.persisted) scene?.dispose();
  });
}

new IntersectionObserver((entries) => {
  heroVisible = entries[0].isIntersecting;
}).observe(hero);

if (reducedMotion) {
  const n = document.createElement('p');
  n.className = 'rm-note';
  n.dataset.k = 'reducedMotion';
  n.textContent = ctx.k('reducedMotion');
  viewPanel.prepend(n);
}

const first = storedLang();
applyLanguage(first, { rerender: first !== lang });
startScene();
