// Builds the standalone prototype site from the canvas screen sources.
//
//   node design/prototype/build.mjs [outDir]
//   TEMA_BRAND_DIR=<brand pack dir> node design/prototype/build.mjs [outDir]
//
// Input:  screens/*.dc.html (the same files as on the design canvas), site.mjs, runtime.js, shell.css
// Output: dist/ with one page per screen, a landing page and vercel.json. No dependencies.
//
// TEMA_BRAND_DIR (optional, absolute or relative to the repository root) points at a co-brand pack:
// a folder with cobrand.json and the parent brand's logos. With it the build adds a "Powered by"
// lockup, recolours the output and can add a brand page; see README.md. Without it the output is
// exactly the plain TEMA build. The pack lives outside tracked files (CLAUDE.md, rule 6).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { groups, screens, ui } from './site.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(process.argv[2] || path.join(here, 'dist'));
const BAR = 44; // height of the presenter bar in px, see shell.css

const slugByFile = Object.fromEntries(screens.map((s) => [s.file, s.slug]));

// --- Co-brand pack (optional) --------------------------------------------------------------------

const repoRoot = path.resolve(here, '../..');
const MIME = { '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
const HEX6 = /^#[0-9a-f]{6}$/i;
const longHex = (h) => (h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h).toUpperCase();

function loadBrand(dirSetting) {
  if (!dirSetting) return null;
  const dir = path.resolve(repoRoot, dirSetting);
  const where = path.join(dir, 'cobrand.json');
  const cfg = JSON.parse(fs.readFileSync(where, 'utf8'));
  const fail = (msg) => { throw new Error(`${where}: ${msg}`); };
  if (typeof cfg.name !== 'string' || !cfg.name.trim()) fail('"name" must be a non-empty string');
  const proto = cfg.prototype || {};
  // A file named by the pack must sit in the pack folder itself.
  const packFile = (name, field) => {
    if (typeof name !== 'string' || !name || path.basename(name) !== name) fail(`${field} must be a file name in the pack folder`);
    return path.join(dir, name);
  };
  // prototype.logo may name lighter copies of the logos for the site; the app reads logo.
  const logo = (key) => {
    const field = proto.logo && proto.logo[key] ? `prototype.logo.${key}` : `logo.${key}`;
    const file = packFile(proto.logo && proto.logo[key] ? proto.logo[key] : cfg.logo && cfg.logo[key], field);
    const mime = MIME[path.extname(file).toLowerCase()] || fail(`${field}: unsupported image type`);
    const data = fs.readFileSync(file);
    // Intrinsic size from the PNG header keeps the layout stable while the image decodes.
    const size = mime === 'image/png' ? { w: data.readUInt32BE(16), h: data.readUInt32BE(20) } : null;
    return { src: `data:${mime};base64,${data.toString('base64')}`, size };
  };
  const remap = {};
  for (const [from, to] of Object.entries(proto.remap || {})) {
    const a = longHex(from), b = longHex(to);
    if (!HEX6.test(a) || !HEX6.test(b)) fail(`prototype.remap: "${from}": "${to}" is not a pair of #rgb or #rrggbb colours`);
    remap[a] = b;
  }
  const book = proto.brandbook ? fs.readFileSync(packFile(proto.brandbook, 'prototype.brandbook'), 'utf8') : null;
  return { name: cfg.name.trim(), onLight: logo('onLight'), onDark: logo('onDark'), remap, book };
}

const brand = loadBrand(process.env.TEMA_BRAND_DIR);

// Colour remap over generated text: #rgb, #rgba, #rrggbb, #rrggbbaa and rgb()/rgba() with integer
// channels, matched case-insensitively. Alpha and the original letter case are kept.
function recolour(text, remap) {
  if (!Object.keys(remap).length) return text;
  const toRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const byRgb = new Map(Object.entries(remap).map(([a, b]) => [toRgb(a).join(','), toRgb(b)]));
  return text
    .replace(/(?<![&\w])#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi, (m, h) => {
      const full = h.length <= 4 ? [...h].map((c) => c + c).join('') : h;
      const to = remap[`#${full.slice(0, 6).toUpperCase()}`];
      if (!to) return m;
      const res = to + full.slice(6).toUpperCase();
      return /[a-f]/.test(h) && h === h.toLowerCase() ? res.toLowerCase() : res;
    })
    .replace(/\b(rgba?\(\s*)(\d{1,3})(\s*,\s*|\s+)(\d{1,3})(\s*,\s*|\s+)(\d{1,3})(?=\s*[,/)])/gi, (m, fn, r, s1, g, s2, b) => {
      const to = byRgb.get(`${+r},${+g},${+b}`);
      return to ? `${fn}${to[0]}${s1}${to[1]}${s2}${to[2]}` : m;
    });
}

// --- Template parser -----------------------------------------------------------------------------

const VOID = new Set(['input', 'br', 'hr', 'img', 'meta', 'link']);
const TAG = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=/>]+(?:="[^"]*")?)*)\s*(\/?)>/g;
const ATTR = /([^\s=/>]+)(?:="([^"]*)")?/g;
const hole = (s, file) => {
  const m = /^\{\{\s*([\w$.]+)\s*\}\}$/.exec(s || '');
  if (!m) throw new Error(`${file}: expected a single {{hole}}, got "${s}"`);
  return m[1];
};

function parse(src, file) {
  const root = { e: '#root', c: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const text = (s) => {
    if (!s) return;
    if (!s.trim()) { if (!s.includes('\n')) top().c.push(' '); return; }
    top().c.push(s.replace(/^\s*\n\s*/, '').replace(/\s*\n\s*$/, ''));
  };
  let last = 0;
  let m;
  TAG.lastIndex = 0;
  while ((m = TAG.exec(src))) {
    text(src.slice(last, m.index));
    last = TAG.lastIndex;
    const [, closing, name, attrSrc, selfClose] = m;
    if (closing) {
      const open = stack.pop();
      if (open.tag !== name) throw new Error(`${file}: </${name}> closes <${open.tag}>`);
      continue;
    }
    const a = {};
    let am;
    ATTR.lastIndex = 0;
    while ((am = ATTR.exec(attrSrc))) a[am[1]] = am[2] === undefined ? '' : am[2];
    let node;
    if (name === 'sc-if') node = { i: hole(a.value, file), c: [] };
    else if (name === 'sc-for') node = { f: hole(a.list, file), as: a.as, c: [] };
    else {
      for (const k of Object.keys(a)) if (k.startsWith('hint-')) delete a[k];
      if (a.href && /^\w+\.dc\.html$/.test(a.href)) {
        const target = a.href.replace('.dc.html', '');
        if (!slugByFile[target]) throw new Error(`${file}: link to unknown screen ${a.href}`);
        a.href = slugByFile[target];
      }
      node = { e: name, a, c: [] };
    }
    top().c.push(node);
    if (!selfClose && !VOID.has(name)) {
      Object.defineProperty(node, 'tag', { value: name, enumerable: false });
      stack.push(node);
    }
  }
  text(src.slice(last));
  if (stack.length !== 1) throw new Error(`${file}: <${top().tag}> is not closed`);
  return root.c;
}

// Depth-first walk over element nodes.
function walk(nodes, fn) {
  for (const n of nodes) {
    if (typeof n === 'string') continue;
    if (n.e) fn(n);
    walk(n.c, fn);
  }
}

const addClass = (n, c) => { n.a.class = n.a.class ? `${n.a.class} ${c}` : c; };

// --- Pages ---------------------------------------------------------------------------------------

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const inlineJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, '');

const FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>';
const HEAD = (title) => `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#06151C">
<title>${esc(title)}</title>
${FONTS}`;

// Co-brand fragments. Every one is empty (or the plain TEMA markup) without a brand pack, so the
// plain build stays byte-for-byte the same. Colours are written in the TEMA palette; the pack's
// remap recolours them together with everything else.
const img = (logo, alt) => `<img src="${logo.src}" alt="${esc(alt)}"${logo.size ? ` width="${logo.size.w}" height="${logo.size.h}"` : ''}>`;
const B = !brand ? { css: '', top: '<div class="mark">TEMA</div>', hero: '', sheet: '', foot: '', screen: '', shell: '' } : {
  css: `.brandline{display:flex;align-items:center;gap:12px;min-width:0}
.cb{display:inline-flex;align-items:center;gap:8px;font:400 12px/16px 'IBM Plex Sans',system-ui,sans-serif;color:#9DB3BD;white-space:nowrap}
.cb img{display:block;width:auto;height:16px}
.cb-rule{flex:none;width:1px;height:20px;background:#4F6B78}
.hero .cb{gap:10px;font-size:13px;line-height:18px}.hero .cb img{height:22px}
.cb-foot{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:24px;padding-top:16px;border-top:1px solid #D5DDE1;max-width:76ch}
.cb-foot .mark{font-size:15px;line-height:20px;color:#0C2C3A}
.cb-foot .cb{color:#4F616B}.cb-foot .cb img{height:18px}
@media (max-width:480px){.top .cb-by{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}}
`,
  top: `<div class="brandline"><div class="mark">TEMA</div><span class="cb-rule" aria-hidden="true"></span><span class="cb"><span class="cb-by" data-t="brandPoweredBy"></span>${img(brand.onDark, brand.name)}</span></div>`,
  hero: `<div class="cb"><span data-t="brandPoweredBy"></span>${img(brand.onDark, brand.name)}</div>\n`,
  sheet: brand.book ? '<h2 data-t="brandGroup"></h2><div class="grid"><a class="card" href="brand"><div class="card-top"><span class="num" aria-hidden="true">Aa</span><span data-t="brandKind"></span></div><b data-t="brandCard"></b><p data-t="brandCardSub"></p></a></div>' : '',
  foot: `<div class="cb-foot"><span class="mark">TEMA</span><span class="cb"><span data-t="brandPoweredBy"></span>${img(brand.onLight, brand.name)}</span></div>`,
  // The presenter bar is built by runtime.js; this adds the lockup next to the TEMA mark.
  screen: `(function () {
  var bar = document.querySelector('.ts-bar');
  if (!bar) return;
  var box = document.createElement('span'), by = document.createElement('span'), logo = new Image();
  box.className = 'ts-cobrand';
  by.className = 'ts-cobrand-by';
  logo.alt = ${inlineJson(brand.name)};
  logo.src = ${inlineJson(brand.onDark.src)};${brand.onDark.size ? `\n  logo.width = ${brand.onDark.size.w};\n  logo.height = ${brand.onDark.size.h};` : ''}
  box.append(by, logo);
  bar.insertBefore(box, bar.children[1] || null);
  var langs = ['en', 'ru', 'kk'], text = window.TEMA_SITE.ui.brandPoweredBy;
  var sync = function () { by.textContent = text[langs.indexOf(document.documentElement.lang)] || text[0]; };
  sync();
  new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
})();
`,
  shell: `
/* Co-brand lockup in the presenter bar, added by build.mjs when a brand pack is set. */
.ts-cobrand { flex: none; display: flex; align-items: center; gap: 8px; margin: 0 6px; color: #9DB3BD; font: 400 12px/16px 'IBM Plex Sans', system-ui, sans-serif; white-space: nowrap; }
.ts-cobrand::before { content: ''; flex: none; width: 1px; height: 18px; margin-right: 2px; background: #4F6B78; }
.ts-cobrand img { display: block; width: auto; height: 14px; }
/* On a phone the lockup shrinks to the logo ("Powered by" stays for screen readers) and the screen
   counter, also shown in the notes, gives its room to the screen title. */
@media (max-width: 599px) {
  .ts-cobrand { margin: 0 4px 0 6px; }
  .ts-cobrand::before { display: none; }
  .ts-cobrand-by { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
}
@media (max-width: 420px) {
  .ts-num { display: none; }
}
`,
};

function buildScreen(s) {
  const file = `${s.file}.dc.html`;
  const src = fs.readFileSync(path.join(here, 'screens', file), 'utf8');
  const body = src.slice(src.indexOf('<x-dc>') + 6, src.indexOf('</x-dc>'));
  const helmet = /<helmet>([\s\S]*?)<\/helmet>/.exec(body);
  const logic = /<script type="text\/x-dc"[^>]*data-props='([^']*)'>([\s\S]*?)<\/script>/.exec(src);
  if (!helmet || !logic) throw new Error(`${file}: helmet or logic script not found`);

  const tpl = parse(body.replace(helmet[0], ''), file).filter((n) => typeof n !== 'string');
  if (tpl.length !== 1 || !tpl[0].e) throw new Error(`${file}: expected one root element`);
  const root = tpl[0];

  // The canvas draws phone screens in a fixed 390 px frame; on the site they fill the device.
  if (s.kind === 'phone') {
    const fixed = /^width: 390px; height: \d+px; /;
    if (!fixed.test(root.a.style)) throw new Error(`${file}: phone root frame not found`);
    root.a.style = root.a.style.replace(fixed, '');
    addClass(root, 'tema-phone');
  } else {
    root.a.style = root.a.style.replace('min-height: 100vh', `min-height: calc(100vh - ${BAR}px)`);
  }
  // Bottom bars stay in view while the screen scrolls.
  walk(tpl, (n) => { if (/^margin-top: auto;/.test(n.a.style || '')) addClass(n, 'tema-dock'); });

  const props = {};
  for (const [k, v] of Object.entries(JSON.parse(logic[1]))) if (!k.startsWith('$')) props[k] = v.default;

  return `${HEAD(`TEMA · ${s.title[0]}`)}
${helmet[1].trim()}
<link rel="stylesheet" href="shell.css">
</head>
<body>
<script src="site.js"></script>
<script src="runtime.js"></script>
<script>
${logic[2].trim()}
TEMA.mount({ slug: ${JSON.stringify(s.slug)}, tpl: ${inlineJson(tpl)}, Component: Component, props: ${inlineJson(props)} });
${B.screen}</script>
</body>
</html>
`;
}

function buildIndex() {
  return `${HEAD('TEMA · clickable prototype')}
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geologica:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&display=swap">
<style>
body{margin:0;background:#0A222D;color:#E6EEF1;font:400 15px/22px 'IBM Plex Sans',system-ui,sans-serif;-webkit-text-size-adjust:100%}
a{color:inherit;text-decoration:none}
a:focus-visible,button:focus-visible{outline:3px solid #F2B233;outline-offset:2px}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 0}
.mark{font:700 20px/24px Geologica,sans-serif;letter-spacing:.14em;color:#F2B233}
.langs{display:flex;gap:2px;background:#12333F;border-radius:12px;padding:2px}
.langs button{min-width:44px;height:44px;border:0;border-radius:10px;background:transparent;color:#C9D8DE;font:500 12px/1 'IBM Plex Mono',monospace;cursor:pointer}
.langs button[aria-pressed=true]{background:#FFFFFF;color:#0C2C3A}
.kk{display:none;background:#FFE7C2;color:#6E3D00;font-size:12.5px;line-height:17px;padding:8px 12px;border-radius:10px;margin-bottom:8px}
.hero{padding:36px 0 28px;display:flex;flex-direction:column;gap:16px}
.kicker{font:500 12px/16px 'IBM Plex Mono',monospace;letter-spacing:.06em;text-transform:uppercase;color:#9DB3BD}
h1{margin:0;font:600 clamp(32px,6vw,56px)/1.08 Geologica,sans-serif;color:#FFFFFF;text-wrap:balance;max-width:17ch}
.sub{max-width:62ch;font-size:17px;line-height:26px;color:#C9D8DE;text-wrap:pretty}
.track{display:grid;grid-template-columns:25fr 25fr 25fr 25fr;height:10px;border-radius:5px;overflow:hidden;max-width:420px}
.track i:nth-child(1){background:#E3E9EC}.track i:nth-child(2){background:#FFE7C2}.track i:nth-child(3){background:#D6EFE8}.track i:nth-child(4){background:#DCE7FF}
.paths{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;max-width:720px}
.path{display:flex;flex-direction:column;gap:2px;padding:16px 18px;border-radius:16px;min-height:44px}
.path b{font:600 17px/24px Geologica,sans-serif}
.path span{font:400 12.5px/18px 'IBM Plex Mono',monospace}
.p1{background:#F2B233;color:#10222C}.p1:hover{background:#FFC552}
.p2{border:1.5px solid #4F6B78;color:#FFFFFF}.p2:hover{border-color:#9DB3BD}
.p2 span{color:#9DB3BD}
.facts{display:flex;flex-wrap:wrap;gap:8px;font:500 12px/16px 'IBM Plex Mono',monospace;color:#9DB3BD}
.facts span{border:1px solid #24424F;border-radius:999px;padding:6px 12px}
.sheet{background:#EEF2F4;color:#10222C;border-radius:28px 28px 0 0;padding:28px 0 40px;margin-top:12px}
h2{margin:28px 0 12px;font:600 20px/26px Geologica,sans-serif;text-wrap:balance}
h2:first-child{margin-top:0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
.card{display:flex;flex-direction:column;gap:8px;background:#FFFFFF;border:1px solid #D5DDE1;border-radius:16px;padding:16px;transition:border-color .15s,transform .15s}
.card:hover{border-color:#0C2C3A;transform:translateY(-2px)}
.card-top{display:flex;align-items:center;justify-content:space-between;gap:8px;font:500 12px/16px 'IBM Plex Mono',monospace;color:#4F616B}
.num{display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:28px;border-radius:8px;background:#0C2C3A;color:#FFFFFF}
.card b{font:600 17px/23px Geologica,sans-serif}
.card p{margin:0;font-size:13.5px;line-height:19px;color:#4F616B}
.role{margin-top:auto;padding-top:4px;font-size:12.5px;line-height:17px;color:#26353D;font-weight:500}
.foot{margin-top:28px;font-size:13px;line-height:19px;color:#4F616B;max-width:76ch}
@media (prefers-reduced-motion:reduce){.card{transition:none}.card:hover{transform:none}}
${B.css}</style>
</head>
<body>
<div class="wrap">
<div class="top">${B.top}<div class="langs" role="group" aria-label="Language" id="langs"></div></div>
<div class="kk" id="kk"></div>
<div class="hero">
<div class="kicker" data-t="heroKicker"></div>
<h1 data-t="heroH1"></h1>
<div class="track" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
<div class="sub" data-t="heroSub"></div>
<div class="paths">
<a class="path p1" href="today"><b data-t="pathExec"></b><span data-t="pathExecSub"></span></a>
<a class="path p2" href="start"><b data-t="pathAuthor"></b><span data-t="pathAuthorSub"></span></a>
</div>
<div class="facts"><span data-t="fact1"></span><span data-t="fact2"></span><span data-t="fact3"></span></div>
${B.hero}</div>
</div>
<div class="sheet"><div class="wrap"><div id="list"></div>${B.sheet}<div class="foot" data-t="foot"></div>${B.foot}</div></div>
<script src="site.js"></script>
<script>
(function () {
  var site = window.TEMA_SITE, LANGS = ['en', 'ru', 'kk'], lang = 'ru';
  try {
    var q = new URLSearchParams(location.search).get('lang');
    if (LANGS.indexOf(q) >= 0) localStorage.setItem('tema.lang', q);
    var l = localStorage.getItem('tema.lang');
    if (LANGS.indexOf(l) >= 0) lang = l;
  } catch (e) {}
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function draw() {
    var i = LANGS.indexOf(lang), T = function (a) { return a[i] || a[0]; };
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-t]').forEach(function (n) { n.textContent = T(site.ui[n.getAttribute('data-t')]); });
    var kk = document.getElementById('kk');
    kk.textContent = site.ui.kkDraft[i];
    kk.style.display = lang === 'kk' ? 'block' : 'none';
    var langs = document.getElementById('langs');
    langs.textContent = '';
    ['ru', 'en', 'kk'].forEach(function (c) {
      var b = el('button', null, c.toUpperCase());
      b.type = 'button';
      b.setAttribute('aria-pressed', String(c === lang));
      b.addEventListener('click', function () { lang = c; try { localStorage.setItem('tema.lang', c); } catch (e) {} draw(); langs.children[['ru', 'en', 'kk'].indexOf(c)].focus(); });
      langs.appendChild(b);
    });
    var list = document.getElementById('list');
    list.textContent = '';
    site.groups.forEach(function (g) {
      list.appendChild(el('h2', null, T(g.title)));
      var grid = el('div', 'grid');
      site.screens.filter(function (s) { return s.group === g.id; }).forEach(function (s) {
        var a = el('a', 'card');
        a.href = s.slug;
        var top = el('div', 'card-top');
        top.append(el('span', 'num', String(s.n)), el('span', null, T(site.ui[s.kind])));
        a.append(top, el('b', null, T(s.title)), el('p', null, T(s.notes[0])), el('div', 'role', T(s.role)));
        grid.appendChild(a);
      });
      list.appendChild(grid);
    });
  }
  draw();
})();
</script>
</body>
</html>
`;
}

// --- Write ---------------------------------------------------------------------------------------

// With a brand pack every generated text file goes through the colour remap.
const emit = (name, text) => fs.writeFileSync(path.join(out, name), brand ? recolour(text, brand.remap) : text);
// The co-brand strings in site.mjs (keys starting with "brand") ship only with a brand pack.
const siteUi = brand ? ui : Object.fromEntries(Object.entries(ui).filter(([k]) => !k.startsWith('brand')));

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const s of screens) emit(`${s.slug}.html`, buildScreen(s));
emit('index.html', buildIndex());
emit('site.js', `window.TEMA_SITE = ${inlineJson({ groups, screens, ui: siteUi })};\n`);
if (brand) {
  emit('runtime.js', fs.readFileSync(path.join(here, 'runtime.js'), 'utf8'));
  emit('shell.css', fs.readFileSync(path.join(here, 'shell.css'), 'utf8') + B.shell);
  if (brand.book) emit('brand.html', brand.book);
} else {
  fs.copyFileSync(path.join(here, 'runtime.js'), path.join(out, 'runtime.js'));
  fs.copyFileSync(path.join(here, 'shell.css'), path.join(out, 'shell.css'));
}
fs.writeFileSync(path.join(out, 'vercel.json'), `${JSON.stringify({
  cleanUrls: true,
  trailingSlash: false,
  headers: [{ source: '/(.*)', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }],
}, null, 2)}\n`);
console.log(`built ${screens.length} screens + index${brand ? ` with a co-brand pack${brand.book ? ' and a brand page' : ''}` : ''} into ${out}`);
