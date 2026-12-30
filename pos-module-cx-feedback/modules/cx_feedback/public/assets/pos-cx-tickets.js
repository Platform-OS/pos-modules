/* CX Feedback: Support ticket UI (CX-57, CX-59). Vanilla JS, no build.
   - Reviews: the Create ticket dialog (fills the review, posts respond=json, swaps the
     card's button for the ticket badge, toast "Ticket #N created in <department>").
   - Ticket rule editor: live "would have matched N reviews in the last 30 days" count
     (listens to cx:filter-change of the shared filter) and the delete confirmation. */
(function () {
  'use strict';
  if (window.posCxTickets) return;
  window.posCxTickets = true;
  var doc = document;
  function $(sel, root) { return (root || doc).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); }
  function closest(el, sel) { return el && el.closest ? el.closest(sel) : null; }
  function toast(text) {
    var t = $('[data-cx-toast]');
    if (!t) return;
    t.textContent = text;
    t.hidden = false;
    clearTimeout(t.cxTkTimer);
    t.cxTkTimer = setTimeout(function () { t.hidden = true; }, 5000);
  }
  function setErrors(form, errors) {
    $$('[data-cx-error]', form).forEach(function (el) { el.textContent = ''; el.hidden = true; });
    $$('[aria-invalid]', form).forEach(function (el) { el.removeAttribute('aria-invalid'); });
    Object.keys(errors || {}).forEach(function (field) {
      var el = $('[data-cx-error="' + field + '"]', form) || $('[data-cx-error="base"]', form);
      if (!el) return;
      var msgs = [].concat(errors[field]).map(function (m) {
        if (field === 'base') return m;
        var label = field.replace(/_id$/, '').replace(/_/g, ' ');
        return label.charAt(0).toUpperCase() + label.slice(1) + ' ' + m;
      });
      el.textContent = msgs.join('. ');
      el.hidden = false;
      var input = $('[name="' + field + '"]', form);
      if (input) input.setAttribute('aria-invalid', 'true');
    });
  }

  /* ---------- Create ticket dialog ---------- */
  var dialog = null, current = null;
  function badge(link) {
    var label = 'Ticket #' + link.ticket_number + (link.status_label ? ' · ' + link.status_label : '');
    if (link.rule_name) label += ' · rule “' + link.rule_name + '”';
    var el;
    if (link.url) { el = doc.createElement('a'); el.href = link.url; el.target = '_top'; } else el = doc.createElement('span');
    el.className = 'pos-cx-tk' + (link.solved ? ' pos-cx-tk--solved' : '');
    el.setAttribute('data-cx-ticket-badge', '');
    el.textContent = label;
    return el;
  }
  doc.addEventListener('click', function (e) {
    var open = closest(e.target, '[data-cx-ticket-open]');
    if (open) {
      dialog = $('[data-cx-ticket-dialog]');
      if (!dialog) return;
      e.preventDefault();
      var data = {};
      try { data = JSON.parse(open.getAttribute('data-cx-ticket-open')); } catch (err) { return; }
      current = { button: open, slot: closest(open, '[data-cx-ticket-slot]') };
      var form = $('form', dialog);
      setErrors(form, {});
      $('[name=review_id]', form).value = data.id;
      $('[data-cx-ticket-who]', dialog).textContent = data.who || '';
      $('[data-cx-ticket-subject]', dialog).textContent = data.subject || '';
      $('[data-cx-ticket-tags]', dialog).textContent = data.tags || '';
      dialog.showModal();
      $('select[name=department_id]', form).focus();
      return;
    }
    var close = closest(e.target, '[data-cx-ticket-dialog] [data-cx-close]');
    if (close) { var d = closest(close, 'dialog'); if (d) d.close(); }
  });
  doc.addEventListener('submit', function (e) {
    var form = e.target;
    if (!closest(form, '[data-cx-ticket-dialog]')) return;
    e.preventDefault();
    var btn = $('[type=submit]', form);
    btn.disabled = true;
    var data = new FormData(form);
    data.set('respond', 'json');
    fetch(form.getAttribute('action'), { method: 'POST', body: data, credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json().catch(function () { return { valid: false, errors: { base: ['Something went wrong (' + r.status + ')'] } }; }); })
      .then(function (res) {
        btn.disabled = false;
        if (!res.valid) { setErrors(form, res.errors); return; }
        var slot = current && current.slot;
        dialog.close();
        if (slot && res.link) { slot.textContent = ''; slot.appendChild(badge(res.link)); var b = $('[data-cx-ticket-badge]', slot); if (b) { b.setAttribute('tabindex', '-1'); b.focus(); } }
        var n = res.link ? res.link.ticket_number : '';
        toast(res.existing ? 'This review already has ticket #' + n : 'Ticket #' + n + ' created' + (res.department ? ' in ' + res.department : ''));
      })
      .catch(function () { btn.disabled = false; setErrors(form, { base: ['Could not create the ticket. Try again.'] }); });
  });

  /* ---------- Ticket rule editor: 30-day match count and delete confirmation ---------- */
  var countTimer = null, countSeq = 0;
  function refreshCount(form) {
    var out = $('[data-cx-rule-count]', form);
    var url = form.getAttribute('data-cx-count-url');
    if (!out || !url) return;
    var params = new URLSearchParams();
    new FormData(form).forEach(function (v, k) {
      if (typeof v === 'string' && k.indexOf('rule[filter]') === 0) params.append(k, v);
    });
    var seq = ++countSeq;
    fetch(url + (url.indexOf('?') < 0 ? '?' : '&') + params.toString(), { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (seq !== countSeq || typeof res.count !== 'number') return;
        out.textContent = res.count + (res.count === 1 ? ' review' : ' reviews');
      })
      .catch(function () { /* keep the server count */ });
  }
  doc.addEventListener('cx:filter-change', function (e) {
    var form = closest(e.target, 'form[data-cx-count-url]');
    if (!form) return;
    clearTimeout(countTimer);
    countTimer = setTimeout(function () { refreshCount(form); }, 400);
  });
  doc.addEventListener('click', function (e) {
    var b = closest(e.target, '[data-cx-confirm]');
    if (b && !window.confirm(b.getAttribute('data-cx-confirm'))) e.preventDefault();
  });
})();
