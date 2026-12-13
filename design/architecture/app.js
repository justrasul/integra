// Browser entry of the architecture page: language switch, the 3D model, the journey, the Defence
// mode, the node sheet, the view panel, chart tooltips and the links from the one-pager to the model. The page is fully
// rendered by build.mjs (Russian by default); this file re-renders it with the same functions from
// page.js when the reader picks another language.

import * as content from './content.js';
import {
  defStatusText,
  makeCtx,
  renderDefence,
  renderDefenceNote,
  renderFallback,
  renderLegend,
  renderMain,
  renderSheet,
  srcNote,
} from './page.js';
import { strings, what } from './strings.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const LANG_KEY = 'tema.lang';
const C = content;
const DEFS = C.security.defences;
// Only the languages of the page, as own values of a list: a crafted ?lang=constructor is not one.
const isLang = (v) => typeof v === 'string' && C.meta.langs.includes(v);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const builtOn = document.documentElement.dataset.built || '';

// --- Language --------------------------------------------------------------------------------------

function storedLang() {
  const q = new URLSearchParams(window.location.search).get('lang');
  if (isLang(q)) return q;
  try {
    const s = window.localStorage.getItem(LANG_KEY);
    if (isLang(s)) return s;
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
const dcard = $('#dcard');
const kkNote = $('#kk-note');
const viewBtn = $('#view-btn');
const viewPanel = $('#view-panel');
const hint = $('#hint');

let scene = null;
let selected = null;
let heroVisible = true;

/** On phones the hero text and the legend step aside while a card or the sheet is open. */
function syncBusy() {
  hero.classList.toggle('busy', !sheet.hidden || !jcard.hidden || !dcard.hidden);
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
  const card = box(jcard) || box(dcard);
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
  html.lang = lang;
  html.dir = 'ltr';
  document.title = ctx.k('docTitle');
  for (const el of $$('[data-k]')) el.textContent = ctx.k(el.dataset.k);
  for (const el of $$('[data-ka]')) el.setAttribute('aria-label', ctx.k(el.dataset.ka));
  for (const b of $$('.langs [data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  kkNote.hidden = lang !== 'kk';
  syncNote();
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
  if (defence.index !== null) showDefence(defence.index, { move: false });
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

/** The Kazakh draft note can take two lines on a phone: the text over the model starts below it. */
function syncNote() {
  hero.style.setProperty('--kk-h', kkNote.hidden ? '0px' : `${kkNote.offsetHeight + 4}px`);
}
window.addEventListener('resize', syncNote);

function setLanguage(next) {
  if (!isLang(next) || next === lang) return;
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
  if (open) {
    closeJourney();
    closeDefence();
  }
}

viewBtn.addEventListener('click', () => {
  if (scene) setViewPanel(viewPanel.hidden);
});

/**
 * Gives the focus back to what opened a panel. A control of the model gets it without scrolling; a
 * link in the one-pager gets it (and the page returns to it) only when the panel was closed from the
 * keyboard, so that a reader who taps "close" stays at the model.
 */
function restoreFocus(el, keyboard) {
  if (!el?.isConnected || el === document.body) return;
  if (hero.contains(el)) el.focus({ preventScroll: true });
  else if (keyboard) el.focus();
}

// --- Node sheet -----------------------------------------------------------------------------------

let sheetOpener = null;

function openSheet(id, { focus = true } = {}) {
  if (sheet.hidden && !sheet.contains(document.activeElement)) sheetOpener = document.activeElement;
  selected = id;
  sheetBody.innerHTML = renderSheet(ctx, id);
  sheet.hidden = false;
  hero.classList.add('sheet-open');
  syncBusy();
  // After the frame: on a touch screen the click that follows the tap would take the focus back.
  if (focus) requestAnimationFrame(() => $('#sheet-title')?.focus({ preventScroll: true }));
}

function closeSheet({ keyboard = false } = {}) {
  if (!selected && sheet.hidden) return;
  selected = null;
  sheet.hidden = true;
  hero.classList.remove('sheet-open');
  syncBusy();
  scene?.select(null);
  restoreFocus(sheetOpener, keyboard);
  sheetOpener = null;
}

function selectNode(id) {
  if (!id) {
    closeSheet();
    return;
  }
  stopJourneyUi();
  stopDefenceUi();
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
  if (!scene) return;
  const fromButton = document.activeElement === $('#play');
  closeSheet();
  setViewPanel(false);
  stopDefenceUi();
  journey.playing = play;
  showStep(i);
  // From the keyboard the focus moves to the pause button, so that Space pauses and does not restart.
  if (fromButton) $('#jc-play').focus({ preventScroll: true });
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

// --- Defence mode: one attack and what stops it at a time -------------------------------------------
// With the 3D model the attack is animated there (scene.js); without WebGL the same cards stand over
// the flat diagram and the blocks are highlighted in it.

const defence = { index: null, playing: false, timer: 0 };
const DEF_MS = 12000;
const defenceBtn = $('#defence-btn');
let defenceOpener = null;

const defenceLabels = (d) => ({
  origin: ctx.k(d.from === 'outside' ? 'attacker' : 'insider'),
  status: defStatusText(ctx, d),
});

function syncDefenceButtons() {
  const b = $('#dc-play');
  b.innerHTML = defence.playing ? pauseIcon : playIcon;
  b.dataset.ka = defence.playing ? 'pauseDefence' : 'playDefence';
  b.setAttribute('aria-label', ctx.k(b.dataset.ka));
  const n = $('#dc-next');
  n.dataset.ka = defence.index === DEFS.length - 1 ? 'restart' : 'nextDefence';
  n.setAttribute('aria-label', ctx.k(n.dataset.ka));
}

function scheduleDefence() {
  clearTimeout(defence.timer);
  if (!defence.playing || document.hidden) return;
  defence.timer = setTimeout(() => {
    if (defence.index < DEFS.length - 1) showDefence(defence.index + 1);
    else {
      defence.playing = false;
      syncDefenceButtons();
    }
  }, DEF_MS);
}

const dcBody = $('#dc-body');
const dcMore = $('#dc-more');

/** The "more below" cue stands while the text of the card continues under its lower edge. */
function syncMore() {
  const more = !dcard.hidden && dcBody.scrollTop + dcBody.clientHeight < dcBody.scrollHeight - 8;
  // The cue is about to go: a keyboard user who stood on it moves on to the next control.
  if (!more && document.activeElement === dcMore) $('#dc-prev').focus({ preventScroll: true });
  dcMore.hidden = !more;
}

dcBody.addEventListener('scroll', syncMore, { passive: true });
window.addEventListener('resize', syncMore);
dcMore.addEventListener('click', () => {
  dcBody.scrollBy({ top: dcBody.clientHeight - 56, behavior: reducedMotion ? 'auto' : 'smooth' });
});

/**
 * Without the 3D model: marks the blocks of a defence in the flat diagram and brings the block where
 * the attack is stopped into the free part of the screen: above the card, which is fixed to the bottom
 * of the screen in this mode, or anywhere on the screen when the block stands beside the card.
 */
function markFallback(d) {
  const svg = $('#fallback-svg svg');
  if (!svg) return;
  svg.dataset.defence = d ? d.status : '';
  let target = null;
  for (const a of $$('a[data-node]', svg)) {
    const id = a.dataset.node;
    a.classList.toggle('fb-hit', !!d && d.nodeIds.includes(id));
    a.classList.toggle('fb-at', !!d && d.at === id);
    a.classList.toggle('fb-from', !!d && d.from === id);
    if (d && d.at === id) target = a;
  }
  if (!target) return;
  const r = target.getBoundingClientRect();
  const card = dcard.getBoundingClientRect();
  const beside = r.left >= card.right + 8 || r.right <= card.left - 8;
  const top = 12;
  const floor = (beside ? window.innerHeight : card.top) - 12;
  if (r.top < top || r.bottom > floor) {
    const centre = (top + floor) / 2;
    window.scrollBy({ top: r.top + r.height / 2 - centre, behavior: reducedMotion ? 'auto' : 'smooth' });
  }
}

function showDefence(i, { move = true } = {}) {
  const d = DEFS[i];
  defence.index = i;
  dcard.hidden = false;
  dcard.dataset.status = d.status;
  hero.classList.add('defending');
  defenceBtn.setAttribute('aria-pressed', 'true');
  syncBusy();
  $('#dc-step').textContent =
    `${ctx.k('defenceWord')} ${ctx.num(i + 1)} ${ctx.k('of')} ${ctx.num(DEFS.length)}`;
  $('#dc-note').innerHTML = renderDefenceNote(ctx);
  dcBody.innerHTML = renderDefence(ctx, i);
  dcBody.scrollTop = 0;
  syncMore();
  $('#dc-dots').replaceChildren(
    ...DEFS.map((x, k) => {
      const dot = document.createElement('span');
      dot.className = `d-${x.status}${k === i ? ' on' : ''}`;
      return dot;
    }),
  );
  syncDefenceButtons();
  if (scene) {
    if (move) scene.defence(i, defenceLabels(d));
    else scene.defenceLabels(defenceLabels(d));
  } else if (move) markFallback(d);
  scheduleDefence();
}

function startDefence(i = 0) {
  const fromButton = document.activeElement === defenceBtn;
  if (defence.index === null) defenceOpener = document.activeElement;
  closeSheet();
  setViewPanel(false);
  stopJourneyUi();
  defence.playing = false;
  showDefence(i);
  // From the keyboard the focus moves into the card: Space plays or pauses, the arrows step.
  if (fromButton) $('#dc-play').focus({ preventScroll: true });
}

/** Hides the defence card without moving the camera (another mode takes over). */
function stopDefenceUi() {
  if (defence.index === null) return;
  clearTimeout(defence.timer);
  defence.index = null;
  defence.playing = false;
  dcard.hidden = true;
  hero.classList.remove('defending');
  delete dcard.dataset.phase;
  dcMore.hidden = true;
  defenceBtn.setAttribute('aria-pressed', 'false');
  markFallback(null);
  syncBusy();
}

function closeDefence({ keyboard = false } = {}) {
  if (defence.index === null) return;
  stopDefenceUi();
  scene?.defence(null);
  restoreFocus(defenceOpener, keyboard);
  defenceOpener = null;
}

defenceBtn.addEventListener('click', () => {
  if (defence.index === null) startDefence(0);
  else closeDefence();
});
$('#dc-close').addEventListener('click', () => closeDefence());
$('#dc-prev').addEventListener('click', () => {
  if (defence.index > 0) showDefence(defence.index - 1);
});
$('#dc-next').addEventListener('click', () => {
  if (defence.index === null) return;
  showDefence(defence.index < DEFS.length - 1 ? defence.index + 1 : 0);
});
$('#dc-play').addEventListener('click', () => {
  if (defence.index === null) return;
  defence.playing = !defence.playing;
  if (defence.playing && defence.index === DEFS.length - 1) {
    showDefence(0);
    return;
  }
  syncDefenceButtons();
  scheduleDefence();
});
document.addEventListener('visibilitychange', scheduleDefence);

// --- Links from the one-pager to the model --------------------------------------------------------

function revealModelLinks() {
  // The Defence cards also work over the flat diagram; the other links need the 3D model.
  for (const b of $$('.link-btn[hidden]')) if (scene || b.dataset.defence !== undefined) b.hidden = false;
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
  if (!b) return;
  if (b.dataset.defence !== undefined) {
    toModel();
    b.focus({ preventScroll: true });
    startDefence(Number(b.dataset.defence));
    return;
  }
  if (!scene) return;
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

// Reset leaves every mode: the card goes, the model returns to its full state and the home view.
$('#reset').addEventListener('click', () => {
  closeSheet();
  stopJourneyUi();
  stopDefenceUi();
  scene?.resetView();
});

// --- Keyboard ----------------------------------------------------------------------------------------

document.addEventListener('keydown', (ev) => {
  if (ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey) return;
  const t = ev.target;
  if (t.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  if (ev.key === 'Escape') {
    if (!sheet.hidden) closeSheet({ keyboard: true });
    else if (!viewPanel.hidden) {
      setViewPanel(false);
      viewBtn.focus({ preventScroll: true });
    } else if (defence.index !== null) closeDefence({ keyboard: true });
    else closeJourney();
    return;
  }
  // The journey and the Defence mode share the keys: arrows step, Space plays or pauses.
  const mode = journey.index !== null ? 'jc' : defence.index !== null ? 'dc' : null;
  if (!mode || !heroVisible) return;
  if (ev.key === 'ArrowRight') {
    ev.preventDefault();
    $(`#${mode}-next`).click();
  } else if (ev.key === 'ArrowLeft') {
    ev.preventDefault();
    $(`#${mode}-prev`).click();
  } else if (ev.key === ' ' && !t.closest?.('button, a, summary')) {
    ev.preventDefault();
    $(`#${mode}-play`).click();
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

/**
 * No WebGL: the flat diagram stands in the normal flow of the page under the hero text. Of the
 * controls only "Defence" stays, because its cards work over the diagram; the rest needs the model.
 */
function showFallback() {
  $('#fallback-svg').innerHTML = renderFallback(ctx);
  $('#fallback').hidden = false;
  $('#stage').hidden = true;
  hero.classList.add('no-3d');
  for (const sel of ['.legend-box', '.cue', '#view-panel', '#jcard', '#play', '#view-btn', '#reset']) {
    $(sel).hidden = true;
  }
  revealModelLinks();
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
      // The card marks the row the animation is at; no row is ever dimmed.
      onDefencePhase: (phase) => {
        dcard.dataset.phase = String(phase);
      },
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
  // Without the 3D model the Defence card is fixed to the screen: it steps aside while the reader is
  // below the diagram, in the one-pager.
  hero.classList.toggle('away', !heroVisible);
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
