/* pos-module-cx-feedback UI behaviour (CX-11). No framework; every page works without it
   (GET forms, links, <details>); this file adds auto-apply, type-ahead, infinite scroll,
   tooltips, the dictionary dialog and embed-mode messages to the host shell. */
(function () {
  'use strict';
  var doc = document;
  doc.documentElement.classList.add('js');
  var embed = doc.body.classList.contains('pos-cx-embed');

  function $(sel, root) { return (root || doc).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); }
  function closest(el, sel) { return el && el.closest ? el.closest(sel) : null; }
  function debounce(fn, ms) {
    var t;
    return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, ms); };
  }

  /* ---------- embed mode: size and URL to the parent (same origin) ---------- */
  function post(msg) {
    if (!embed || window.parent === window) return;
    try { window.parent.postMessage(msg, location.origin); } catch (e) { /* parent on another origin */ }
  }
  function postUrl() {
    var params = new URLSearchParams(location.search);
    params.delete('embed');
    post({ type: 'cx:url', path: location.pathname, query: params.toString() });
  }
  function withEmbed(url) {
    if (!embed) return url;
    var u = new URL(url, location.href);
    u.searchParams.set('embed', '1');
    return u.pathname + u.search + u.hash;
  }
  if (embed) {
    var lastH = 0;
    var sendSize = function () {
      var h = Math.ceil(doc.documentElement.getBoundingClientRect().height);
      if (h !== lastH) { lastH = h; post({ type: 'cx:resize', height: h }); }
    };
    if (window.ResizeObserver) new ResizeObserver(sendSize).observe(doc.documentElement);
    else setInterval(sendSize, 500);
    window.addEventListener('load', sendSize);
    sendSize();
    postUrl();
    doc.addEventListener('click', function (e) {
      var a = closest(e.target, 'a[href^="/cx-feedback"]');
      if (a) a.setAttribute('href', withEmbed(a.getAttribute('href')));
    }, true);
  }

  /* ---------- filter forms: apply on change, swap the results in place ---------- */
  function formUrl(form) {
    var data = new FormData(form);
    var params = new URLSearchParams();
    var custom = data.get('range') === 'custom';
    if (custom && !(data.get('from') && data.get('to'))) return null;
    data.forEach(function (v, k) {
      if (typeof v !== 'string' || v === '') return;
      if (k === 'range' && (v === 'custom' || v === '30d')) return;
      if ((k === 'from' || k === 'to') && !custom) return;
      if (k.indexOf('ms_q') === 0) return;
      params.append(k, v);
    });
    var qs = params.toString();
    return withEmbed(form.getAttribute('action') + (qs ? '?' + qs : ''));
  }

  var swapSeq = 0;
  function swapTo(url, push) {
    var seq = ++swapSeq;
    $$('[data-cx-swap]').forEach(function (r) { r.setAttribute('aria-busy', 'true'); });
    return fetch(url, { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.text(); })
      .then(function (html) {
        if (seq !== swapSeq) return;
        var next = new DOMParser().parseFromString(html, 'text/html');
        var active = doc.activeElement;
        var activeId = active && active.id;
        var activeVal = active && active.value;
        var caret = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
        var openIds = $$('details[open][id]').map(function (d) { return d.id; });
        $$('[data-cx-swap]').forEach(function (r) {
          var n = next.getElementById(r.id);
          if (n) r.replaceWith(doc.importNode(n, true));
        });
        if (push) history.pushState({ cx: 1 }, '', url); else history.replaceState({ cx: 1 }, '', url);
        postUrl();
        openIds.forEach(function (id) { var d = doc.getElementById(id); if (d) d.open = true; });
        init();
        if (!activeId) return;
        var el = doc.getElementById(activeId);
        if (!el) return;
        if (el.type !== 'checkbox' && el.type !== 'radio' && typeof activeVal === 'string' && el.value !== activeVal) el.value = activeVal;
        el.focus();
        if (caret !== null && el.setSelectionRange) { try { el.setSelectionRange(caret, caret); } catch (e) { /* not a text input */ } }
        if (el.hasAttribute('data-cx-ms-search')) filterOptions(el);
      })
      .catch(function () { if (seq === swapSeq) location.href = url; });
  }
  window.addEventListener('popstate', function (e) { if (e.state && e.state.cx) location.reload(); });

  function apply(form, push) {
    var url = formUrl(form);
    if (url) swapTo(url, push);
  }
  var applySearch = debounce(function (form) { apply(form, false); }, 300);

  doc.addEventListener('change', function (e) {
    var t = e.target;
    var form = t.form;
    if (!form || !form.hasAttribute('data-cx-filters')) return;
    if (t.hasAttribute('data-cx-ms-search') || t.hasAttribute('data-cx-search')) return;
    if (t.name === 'range') {
      var dates = $('[data-cx-dates]', form);
      if (dates) dates.hidden = t.value !== 'custom';
      if (t.value === 'custom') { var f = $('input[name=from]', form); if (f) f.focus(); return; }
    }
    apply(form, true);
  });
  doc.addEventListener('input', function (e) {
    var t = e.target;
    if (t.hasAttribute('data-cx-search')) applySearch(t.form);
    if (t.hasAttribute('data-cx-ms-search')) filterOptions(t);
    if (t.hasAttribute('data-cx-dict-search')) filterDictionary(t.value);
  });
  doc.addEventListener('submit', function (e) {
    if (e.target.hasAttribute('data-cx-filters')) { e.preventDefault(); apply(e.target, true); }
  });
  doc.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.hasAttribute && e.target.hasAttribute('data-cx-ms-search')) e.preventDefault();
    if (e.key === 'Escape') {
      hideTip();
      var dd = closest(e.target, 'details.pos-cx-dd[open]');
      if (dd) { dd.open = false; var sm = $('summary', dd); if (sm) sm.focus(); }
    }
  });
  doc.addEventListener('click', function (e) {
    $$('details.pos-cx-dd[open]').forEach(function (d) { if (!d.contains(e.target)) d.open = false; });
  });
  doc.addEventListener('toggle', function (e) {
    var d = e.target;
    if (d.classList && d.classList.contains('pos-cx-dd') && d.open) { var s = $('[data-cx-ms-search]', d); if (s) s.focus(); }
  }, true);

  /* ---------- multiselect with type-ahead ---------- */
  function filterList(box, value) {
    var q = value.trim().toLowerCase();
    var shown = 0;
    $$('.pos-cx-check', box).forEach(function (row) {
      var match = !q || (row.getAttribute('data-label') || '').indexOf(q) !== -1;
      row.hidden = !match;
      if (match) shown++;
    });
    var note = $('[data-cx-ms-empty]', box);
    if (note) note.hidden = shown > 0;
  }
  var remoteCache = {};
  var loadRemote = debounce(function (box, q) {
    var remote = box.getAttribute('data-cx-remote');
    var key = remote + '|' + q;
    if (!remoteCache[key]) {
      remoteCache[key] = fetch(remote + (remote.indexOf('?') === -1 ? '?' : '&') + 'q=' + encodeURIComponent(q), { credentials: 'same-origin' })
        .then(function (r) { return r.json(); });
    }
    remoteCache[key].then(function (data) {
      var list = $('.pos-cx-ms-list', box);
      var name = box.getAttribute('data-cx-name');
      var have = {};
      $$('input[type=checkbox]', list).forEach(function (i) { have[i.value] = true; });
      (data.values || []).forEach(function (v, n) {
        if (have[v.value]) return;
        var label = doc.createElement('label');
        label.className = 'pos-cx-check';
        label.setAttribute('data-label', String(v.label).toLowerCase());
        var input = doc.createElement('input');
        input.type = 'checkbox'; input.name = name; input.value = v.value; input.id = box.id + '-r' + q.length + '-' + n;
        label.appendChild(input);
        label.appendChild(doc.createTextNode(' ' + v.label));
        list.appendChild(label);
      });
      var s = $('[data-cx-ms-search]', box);
      if (s) filterList(box, s.value);
    }).catch(function () { /* keep the local options */ });
  }, 250);
  function filterOptions(input) {
    var box = closest(input, '[data-cx-ms]');
    if (!box) return;
    filterList(box, input.value);
    if (box.hasAttribute('data-cx-more') && box.getAttribute('data-cx-remote') && input.value.trim()) loadRemote(box, input.value.trim());
  }

  doc.addEventListener('click', function (e) {
    var rm = closest(e.target, '[data-cx-untag]');
    if (rm) {
      var cb = doc.getElementById(rm.getAttribute('data-cx-untag'));
      if (cb) { cb.checked = false; cb.dispatchEvent(new Event('change', { bubbles: true })); }
      return;
    }
    var more = closest(e.target, '[data-cx-showall]');
    if (more) {
      var target = doc.getElementById(more.getAttribute('aria-controls'));
      var isOpen = more.getAttribute('aria-expanded') === 'true';
      if (target) target.hidden = isOpen;
      more.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
      more.textContent = more.getAttribute(isOpen ? 'data-closed' : 'data-open');
      return;
    }
    var next = closest(e.target, '[data-cx-next]');
    if (next) { e.preventDefault(); loadMore(next); }
  });

  /* ---------- infinite scroll ---------- */
  var observer = null;
  function watchMore() {
    if (observer) { observer.disconnect(); observer = null; }
    var next = $('[data-cx-next]');
    if (!next || !('IntersectionObserver' in window)) return;
    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) loadMore(en.target); });
    }, { rootMargin: '400px 0px' });
    observer.observe(next);
  }
  function loadMore(el) {
    if (el.getAttribute('data-loading')) return;
    el.setAttribute('data-loading', '1');
    var wrap = closest(el, '[data-cx-pager]');
    var status = wrap && $('[data-cx-loading]', wrap);
    if (status) status.hidden = false;
    el.hidden = true;
    fetch(el.getAttribute('data-cx-next'), { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.text(); })
      .then(function (html) {
        var tmp = new DOMParser().parseFromString(html, 'text/html');
        var list = $('[data-cx-list]');
        var seen = {};
        $$('[data-cx-card]', list).forEach(function (c) { seen[c.id] = true; });
        $$('[data-cx-card]', tmp.body).forEach(function (c) {
          if (seen[c.id]) return;
          var node = doc.importNode(c, true);
          if (wrap) list.insertBefore(node, wrap); else list.appendChild(node);
        });
        var pager = $('[data-cx-pager]', tmp.body);
        if (wrap) { if (pager) wrap.replaceWith(doc.importNode(pager, true)); else wrap.remove(); }
        watchMore();
      })
      .catch(function () {
        el.hidden = false; el.removeAttribute('data-loading');
        if (status) status.hidden = true;
      });
  }

  /* ---------- floating tooltips for chart marks ---------- */
  var floatEl = null;
  function showTip(el) {
    if (!floatEl) {
      floatEl = doc.createElement('div');
      floatEl.className = 'pos-cx-float';
      floatEl.setAttribute('role', 'tooltip');
      floatEl.hidden = true;
      doc.body.appendChild(floatEl);
    }
    floatEl.textContent = el.getAttribute('data-cx-tip');
    floatEl.hidden = false;
    var r = el.getBoundingClientRect();
    var fw = floatEl.offsetWidth;
    var fh = floatEl.offsetHeight;
    var x = r.left + window.scrollX + r.width / 2 - fw / 2;
    var y = r.top + window.scrollY - fh - 8;
    x = Math.max(8 + window.scrollX, Math.min(x, window.scrollX + doc.documentElement.clientWidth - fw - 8));
    if (y < window.scrollY) y = r.bottom + window.scrollY + 8;
    floatEl.style.left = x + 'px';
    floatEl.style.top = y + 'px';
  }
  function hideTip() { if (floatEl) floatEl.hidden = true; }
  doc.addEventListener('mouseover', function (e) { var t = closest(e.target, '[data-cx-tip]'); if (t) showTip(t); });
  doc.addEventListener('mouseout', function (e) { if (closest(e.target, '[data-cx-tip]')) hideTip(); });
  doc.addEventListener('focusin', function (e) { var t = closest(e.target, '[data-cx-tip]'); if (t) showTip(t); else hideTip(); });

  /* ---------- dictionary ---------- */
  function filterDictionary(value) {
    var q = value.trim().toLowerCase();
    var shown = 0;
    $$('[data-cx-topic-row]').forEach(function (row) {
      var m = !q || row.getAttribute('data-name').indexOf(q) !== -1;
      row.hidden = !m;
      if (m) shown++;
    });
    var none = $('[data-cx-dict-none]');
    if (none) none.hidden = shown > 0;
  }
  function toast(text) {
    var t = $('[data-cx-toast]');
    if (!t) return;
    t.textContent = text;
    t.hidden = false;
    clearTimeout(t.cxTimer);
    t.cxTimer = setTimeout(function () { t.hidden = true; }, 5000);
  }
  function tagInput(box) {
    var input = $('input[type=text]', box);
    var name = box.getAttribute('data-cx-tags');
    function add(text) {
      text = String(text).trim();
      if (!text) return;
      var dup = $$('input[type=hidden]', box).some(function (h) { return h.value.toLowerCase() === text.toLowerCase(); });
      if (dup) return;
      var tag = doc.createElement('span');
      tag.className = 'pos-cx-tag';
      var h = doc.createElement('input');
      h.type = 'hidden'; h.name = name; h.value = text;
      var b = doc.createElement('button');
      b.type = 'button'; b.setAttribute('aria-label', 'Remove ' + text); b.textContent = '×';
      b.addEventListener('click', function () { tag.remove(); input.focus(); });
      tag.appendChild(doc.createTextNode(text));
      tag.appendChild(h);
      tag.appendChild(b);
      box.insertBefore(tag, input);
    }
    box.cxAdd = add;
    box.cxClear = function () { $$('.pos-cx-tag', box).forEach(function (t) { t.remove(); }); };
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(input.value); input.value = ''; }
      else if (e.key === 'Backspace' && !input.value) { var last = $$('.pos-cx-tag', box).pop(); if (last) last.remove(); }
    });
  }
  var MESSAGES = { 'already exists': 'A topic with this name already exists' };
  function setErrors(form, errors) {
    $$('[data-cx-error]', form).forEach(function (el) { el.textContent = ''; el.hidden = true; });
    $$('[aria-invalid]', form).forEach(function (el) { el.removeAttribute('aria-invalid'); });
    var firstInput = null;
    Object.keys(errors || {}).forEach(function (field) {
      var el = $('[data-cx-error="' + field + '"]', form) || $('[data-cx-error="base"]', form);
      if (!el) return;
      var msgs = [].concat(errors[field]).map(function (m) {
        if (MESSAGES[m]) return MESSAGES[m];
        if (field === 'name' && m === "can't be blank") return 'Enter a topic name';
        return field === 'base' ? m : field.charAt(0).toUpperCase() + field.slice(1) + ' ' + m;
      });
      el.textContent = msgs.join('. ');
      el.hidden = false;
      var input = $('[name="' + field + '"]', form);
      if (input) { input.setAttribute('aria-invalid', 'true'); if (!firstInput) firstInput = input; }
    });
    if (firstInput) firstInput.focus();
  }
  function postForm(form) {
    var data = new FormData(form);
    data.set('respond', 'json');
    return fetch(form.getAttribute('action'), { method: 'POST', body: data, credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) {
        return r.json().catch(function () { return { valid: false, ok: false, errors: { base: ['Something went wrong (' + r.status + ')'] } }; });
      });
  }
  function initDictionary() {
    var dialog = $('[data-cx-topic-dialog]');
    if (!dialog || dialog.cxInit) return;
    dialog.cxInit = true;
    var form = $('form', dialog);
    var tags = $('[data-cx-tags]', form);
    tagInput(tags);
    function open(topic) {
      form.reset();
      tags.cxClear();
      setErrors(form, {});
      $('[name=op]', form).value = topic ? 'update' : 'create';
      $('[name=id]', form).value = topic ? topic.id : '';
      $('[data-cx-dialog-title]', dialog).textContent = topic ? 'Edit topic' : 'Add topic';
      if (topic) {
        $('[name=name]', form).value = topic.name || '';
        $('[name=description]', form).value = topic.description || '';
        (topic.examples || []).forEach(tags.cxAdd);
      }
      dialog.showModal();
      $('[name=name]', form).focus();
    }
    doc.addEventListener('click', function (e) {
      if (closest(e.target, '[data-cx-add-topic]')) { e.preventDefault(); open(null); return; }
      var edit = closest(e.target, '[data-cx-edit-topic]');
      if (edit) { e.preventDefault(); open(JSON.parse(edit.getAttribute('data-cx-edit-topic'))); return; }
      if (closest(e.target, '[data-cx-close]')) { var d = closest(e.target, 'dialog'); if (d) d.close(); }
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var pending = $('input[type=text]', tags);
      if (pending.value.trim()) { tags.cxAdd(pending.value); pending.value = ''; }
      var btn = $('[type=submit]', form);
      btn.disabled = true;
      postForm(form).then(function (res) {
        btn.disabled = false;
        if (res.valid) { dialog.close(); location.reload(); } else setErrors(form, res.errors);
      }).catch(function () { btn.disabled = false; setErrors(form, { base: ['Could not save. Try again.'] }); });
    });
    var del = $('[data-cx-delete-dialog]');
    if (del) {
      var dform = $('form', del);
      doc.addEventListener('click', function (e) {
        var b = closest(e.target, '[data-cx-delete-topic]');
        if (!b) return;
        e.preventDefault();
        var t = JSON.parse(b.getAttribute('data-cx-delete-topic'));
        $('[name=id]', dform).value = t.id;
        $('[data-cx-delete-name]', del).textContent = t.name;
        del.showModal();
        $('[data-cx-close]', del).focus();
      });
      dform.addEventListener('submit', function (e) {
        e.preventDefault();
        postForm(dform).then(function (res) {
          if (res.valid) { del.close(); location.reload(); } else { del.close(); toast('Could not delete the topic.'); }
        });
      });
    }
  }
  function initRetry() {
    var retry = $('[data-cx-retry]');
    if (!retry || retry.cxInit) return;
    retry.cxInit = true;
    retry.addEventListener('submit', function (e) {
      e.preventDefault();
      var n = retry.getAttribute('data-count');
      var btn = $('[type=submit]', retry);
      btn.disabled = true;
      postForm(retry).then(function (res) {
        toast(res.ok ? n + (n === '1' ? ' review' : ' reviews') + ' queued' : 'Could not queue the reviews.');
      });
    });
  }

  /* ---------- sortable tables and row links (By agent, CX-51) ---------- */
  doc.addEventListener('click', function (e) {
    var btn = closest(e.target, '[data-cx-sort]');
    if (btn) {
      var th = closest(btn, 'th');
      var table = closest(th, 'table');
      var col = Array.prototype.indexOf.call(th.parentNode.children, th);
      var dir = th.getAttribute('aria-sort') === 'descending' ? 'ascending' : 'descending';
      $$('th[aria-sort]', table).forEach(function (h) { h.setAttribute('aria-sort', 'none'); });
      th.setAttribute('aria-sort', dir);
      var num = btn.getAttribute('data-cx-sort') === 'num';
      var body = table.tBodies[0];
      var rows = Array.prototype.slice.call(body.rows);
      rows.sort(function (a, b) {
        var x = a.cells[col].getAttribute('data-sort') || '';
        var y = b.cells[col].getAttribute('data-sort') || '';
        var c = num ? (parseFloat(x) || 0) - (parseFloat(y) || 0) : x.localeCompare(y);
        return dir === 'ascending' ? c : -c;
      });
      rows.forEach(function (r) { body.appendChild(r); });
      return;
    }
    var tr = closest(e.target, 'tr[data-cx-row-link]');
    if (tr && !closest(e.target, 'a,button,input,select')) {
      var link = $('a[href]', tr);
      if (link) link.click();
    }
  });

  /* ---------- survey forms: close warning (CX-52), live preview (CX-53) ---------- */
  doc.addEventListener('change', function (e) {
    var t = e.target;
    if (t.hasAttribute && t.hasAttribute('data-cx-status')) {
      var w = $('[data-cx-close-warning]');
      if (w) w.hidden = t.value !== 'closed';
    }
  });
  doc.addEventListener('input', function (e) {
    var t = e.target;
    var key = t.getAttribute && t.getAttribute('data-cx-preview');
    if (!key) return;
    $$('[data-cx-preview-out="' + key + '"]').forEach(function (o) {
      o.textContent = t.value || o.getAttribute('data-cx-default') || '';
    });
  });

  function init() {
    watchMore();
    initDictionary();
    initRetry();
    $$('[data-cx-dates]').forEach(function (d) {
      var form = closest(d, 'form');
      var r = form && $('[name=range]', form);
      if (r) d.hidden = r.value !== 'custom';
    });
  }
  init();
})();
