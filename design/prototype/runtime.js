/*
 * Minimal runtime for the standalone prototype site.
 *
 * It renders the screen templates (compiled to a small tree by build.mjs) and re-renders the whole
 * screen on every state change. It supports exactly what the screens use: {{holes}}, loops,
 * conditions, click/change handlers and controlled inputs. This is design tooling for a clickable
 * prototype, not application code.
 */
(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var HOLE = /\{\{\s*([\w$.]+)\s*\}\}/g;
  var WHOLE = /^\{\{\s*([\w$.]+)\s*\}\}$/;
  var LANGS = ['en', 'ru', 'kk'];
  var site = window.TEMA_SITE;

  function storedLang() {
    try {
      var q = new URLSearchParams(window.location.search).get('lang');
      if (q && LANGS.indexOf(q) >= 0) window.localStorage.setItem('tema.lang', q);
      var l = window.localStorage.getItem('tema.lang');
      return LANGS.indexOf(l) >= 0 ? l : null;
    } catch (e) { return null; }
  }

  function lookup(path, scope) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    var parts = path.split('.');
    var o = scope;
    for (var i = 0; i < parts.length; i++) {
      if (o == null) return undefined;
      o = o[parts[i]];
    }
    return o;
  }

  function interp(raw, scope) {
    return raw.replace(HOLE, function (_, p) {
      var v = lookup(p, scope);
      return v == null ? '' : String(v);
    });
  }

  function renderList(nodes, scope, ns, parent) {
    for (var i = 0; i < nodes.length; i++) renderNode(nodes[i], scope, ns, parent);
  }

  function renderNode(n, scope, ns, parent) {
    if (typeof n === 'string') {
      parent.appendChild(document.createTextNode(interp(n, scope)));
      return;
    }
    if (n.i !== undefined) {
      if (lookup(n.i, scope)) renderList(n.c, scope, ns, parent);
      return;
    }
    if (n.f !== undefined) {
      var list = lookup(n.f, scope) || [];
      for (var k = 0; k < list.length; k++) {
        var child = Object.create(scope);
        child[n.as] = list[k];
        renderList(n.c, child, ns, parent);
      }
      return;
    }
    var tag = n.e;
    if (tag === 'svg') ns = SVG_NS;
    var el = ns ? document.createElementNS(ns, tag) : document.createElement(tag);
    var isField = tag === 'input' || tag === 'textarea' || tag === 'select';
    var controlledValue;
    for (var name in n.a) {
      var raw = n.a[name];
      var m = WHOLE.exec(raw);
      var val = m ? lookup(m[1], scope) : interp(raw, scope);
      if (/^on[A-Z]/.test(name)) {
        if (typeof val === 'function') bind(el, tag, n.a.type, name, val);
      } else if (name === 'checked' || name === 'disabled') {
        if (val) el.setAttribute(name, '');
        el[name] = !!val;
      } else if (name === 'value' && isField) {
        controlledValue = val == null ? '' : String(val);
      } else if (name.indexOf('aria-') === 0) {
        if (val != null) el.setAttribute(name, String(val));
      } else if (val != null && val !== false) {
        el.setAttribute(name, String(val));
      }
    }
    renderList(n.c, scope, ns, el);
    if (controlledValue !== undefined) {
      el.value = controlledValue;
      el.__controlled = true;
    }
    parent.appendChild(el);
  }

  function bind(el, tag, type, name, fn) {
    var ev = name.slice(2).toLowerCase();
    if (ev === 'change' && (tag === 'textarea' || (tag === 'input' && type !== 'checkbox' && type !== 'radio'))) ev = 'input';
    el.addEventListener(ev, function (e) { fn(e); });
  }

  var FOCUSABLE = 'a[href],button,input,textarea,select';
  var mounted = null;

  function render() {
    var m = mounted;
    m.pending = false;
    var vals = m.inst.renderVals();
    var root = m.root;

    // Remember focus, caret and the values of inputs the screen does not control.
    var active = document.activeElement;
    var focusIndex = -1, focusTag = null, selStart = null, selEnd = null;
    if (active && root.contains(active)) {
      focusIndex = Array.prototype.indexOf.call(root.querySelectorAll(FOCUSABLE), active);
      focusTag = active.tagName;
      try { selStart = active.selectionStart; selEnd = active.selectionEnd; } catch (e) {}
    }
    var kept = {};
    var fields = root.querySelectorAll('input[id],textarea[id],select[id]');
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (!f.__controlled && f.type !== 'checkbox' && f.type !== 'radio') kept[f.id] = f.value;
    }

    var frag = document.createDocumentFragment();
    renderList(m.tpl, Object.create(vals), null, frag);
    root.replaceChildren(frag);

    for (var id in kept) {
      var again = document.getElementById(id);
      if (again && !again.__controlled) again.value = kept[id];
    }
    if (focusIndex >= 0) {
      var target = root.querySelectorAll(FOCUSABLE)[focusIndex];
      if (target && target.tagName === focusTag) {
        target.focus({ preventScroll: true });
        if (selStart != null) { try { target.setSelectionRange(selStart, selEnd); } catch (e) {} }
      }
    }
    syncShell();
  }

  function DCLogic() { this.props = {}; this.state = null; }
  DCLogic.prototype.setState = function (patch) {
    this.state = Object.assign({}, this.state, patch);
    if (mounted && !mounted.pending) {
      mounted.pending = true;
      Promise.resolve().then(render);
    }
  };
  window.DCLogic = DCLogic;

  // ---------------------------------------------------------------------------------------------
  // Presenter shell: top bar, screen list, device frame and notes.
  // ---------------------------------------------------------------------------------------------

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function currentLang() {
    var l = null;
    try { l = window.localStorage.getItem('tema.lang'); } catch (e) {}
    if (LANGS.indexOf(l) < 0) l = (mounted && mounted.inst.state && mounted.inst.state.lang) || 'ru';
    return l;
  }

  function buildShell(page) {
    document.body.className = 'k-' + page.kind;
    var bar = el('div', 'ts-bar');
    var home = el('a', 'ts-home');
    home.href = './';
    var where = el('div', 'ts-where');
    var notesBtn = el('button', 'ts-btn ts-notes-btn', '?');
    notesBtn.type = 'button';
    var prev = el('a', 'ts-btn', '‹');
    var next = el('a', 'ts-btn', '›');
    var idx = site.screens.indexOf(page);
    var p = site.screens[(idx + site.screens.length - 1) % site.screens.length];
    var nx = site.screens[(idx + 1) % site.screens.length];
    prev.href = p.slug;
    next.href = nx.slug;
    bar.append(home, where, notesBtn, prev, next);

    var stage = el('div', 'ts-stage');
    var rail = el('nav', 'ts-rail');
    var deviceWrap = el('div', 'ts-device-wrap');
    var device = el('div', 'ts-device');
    var root = el('div');
    root.id = 'tema-root';
    device.appendChild(root);
    var hint = el('div', 'ts-hint');
    deviceWrap.append(device, hint);
    var notes = el('aside', 'ts-notes');
    stage.append(rail, deviceWrap, notes);
    document.body.append(bar, stage);

    notesBtn.addEventListener('click', function () {
      var open = notes.classList.toggle('open');
      notesBtn.setAttribute('aria-expanded', String(open));
    });
    notesBtn.setAttribute('aria-expanded', 'false');

    return { page: page, home: home, where: where, notesBtn: notesBtn, prev: prev, next: next, rail: rail, notes: notes, hint: hint, root: root, prevScreen: p, nextScreen: nx, lang: null };
  }

  var shell = null;

  function syncShell() {
    if (!shell) return;
    var lang = currentLang();
    if (shell.lang === lang) return;
    shell.lang = lang;
    var i = LANGS.indexOf(lang);
    var T = function (a) { return a[i] || a[0]; };
    var ui = site.ui, page = shell.page;
    document.documentElement.lang = lang;
    document.title = 'TEMA · ' + T(page.title);

    shell.home.textContent = '';
    shell.home.append(el('span', 'ts-mark', 'TEMA'), el('span', 'ts-all', '‹ ' + T(ui.all)));
    shell.where.textContent = '';
    shell.where.append(el('span', 'ts-num', page.n + ' / ' + site.screens.length), el('span', 'ts-title', T(page.title)), el('span', 'ts-demo', T(ui.demo)));
    shell.notesBtn.setAttribute('aria-label', T(ui.notice));
    shell.prev.setAttribute('aria-label', T(ui.prev) + ': ' + T(shell.prevScreen.title));
    shell.next.setAttribute('aria-label', T(ui.next) + ': ' + T(shell.nextScreen.title));
    shell.hint.textContent = T(ui.scroll);

    shell.rail.textContent = '';
    site.groups.forEach(function (g) {
      shell.rail.appendChild(el('div', 'ts-group', T(g.title)));
      site.screens.filter(function (s) { return s.group === g.id; }).forEach(function (s) {
        var a = el('a', 'ts-link' + (s === page ? ' on' : ''));
        a.href = s.slug;
        if (s === page) a.setAttribute('aria-current', 'page');
        a.append(el('span', 'ts-link-n', String(s.n)), el('span', null, T(s.title)));
        shell.rail.appendChild(a);
      });
    });

    var n = shell.notes;
    n.textContent = '';
    n.append(el('div', 'ts-n-kicker', T(ui.screen) + ' ' + page.n + ' ' + T(ui.of) + ' ' + site.screens.length + ' · ' + T(page.role)));
    n.append(el('h2', 'ts-n-title', T(page.title)));
    n.append(el('div', 'ts-n-label', T(ui.notice)));
    var ul = el('ul', 'ts-n-list');
    page.notes.forEach(function (x) { ul.appendChild(el('li', null, T(x))); });
    n.append(ul);
    n.append(el('div', 'ts-n-label', T(ui.tryIt)));
    n.append(el('div', 'ts-n-try', T(page.tryIt)));
    var nav = el('div', 'ts-n-nav');
    var a1 = el('a', 'ts-n-prev', '‹ ' + T(ui.prev));
    a1.href = shell.prevScreen.slug;
    var a2 = el('a', 'ts-n-next', T(ui.next) + ': ' + T(shell.nextScreen.title) + ' ›');
    a2.href = shell.nextScreen.slug;
    nav.append(a1, a2);
    n.append(nav);
  }

  window.TEMA = {
    mount: function (cfg) {
      var page = site.screens.filter(function (s) { return s.slug === cfg.slug; })[0];
      shell = buildShell(page);
      var inst = new cfg.Component();
      inst.props = Object.assign({}, cfg.props);
      var l = storedLang();
      if (l) inst.props.lang = l;
      mounted = { inst: inst, tpl: cfg.tpl, root: shell.root, pending: false };
      render();
      if (typeof inst.componentDidMount === 'function') inst.componentDidMount();
    },
    lang: storedLang,
  };
})();
