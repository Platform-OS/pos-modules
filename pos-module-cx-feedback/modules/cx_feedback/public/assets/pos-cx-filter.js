/* Shared review filter block (CX-27): behaviour of modules/cx_feedback/filters/review_filter.
   Vanilla JS, no build. Every [data-cxf] block on the page is set up once; blocks added later
   can call window.pos.cxFilter.init(element). The "Reads as" text mirrors
   helpers/filters/sentence (the server text is the one stored). */
(function () {
  'use strict';
  window.pos = window.pos || {};
  if (window.pos.cxFilter) {
    window.pos.cxFilter.initAll();
    return;
  }
  var MAX_ROWS = 10;

  function all(root, sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); }
  function lower(s) { return (s || '').toLowerCase(); }

  function msChosen(ms) {
    return all(ms, 'input[type=checkbox]:checked').map(function (cb) {
      var span = cb.parentNode.querySelector('span');
      return span ? span.textContent.trim() : cb.value;
    });
  }

  // the field filters of the selected survey (CX-48); the other groups are hidden and disabled
  function activeFields(root) {
    return all(root, '[data-cxf-survey-group]').filter(function (g) { return !g.hidden; });
  }

  function surveyClause(root) {
    var sel = root.querySelector('select[data-cxf-survey]');
    if (!sel || sel.selectedIndex < 0) return null;
    var opt = sel.options[sel.selectedIndex];
    return opt.getAttribute('data-cxf-default') === '1' ? null : 'survey is ' + opt.text.trim();
  }

  function switchSurvey(root) {
    var sel = root.querySelector('[data-cxf-survey]');
    if (!sel) return;
    all(root, '[data-cxf-survey-group]').forEach(function (g) {
      var on = g.getAttribute('data-cxf-survey-group') === sel.value;
      g.hidden = !on;
      all(g, 'input[type=checkbox]').forEach(function (cb) { cb.disabled = !on; });
    });
  }

  function sentence(root) {
    var clauses = [];
    var sc = surveyClause(root);
    if (sc) clauses.push(sc);
    var scores = all(root, '[data-cxf-score]:checked').map(function (cb) { return parseInt(cb.value, 10); })
      .sort(function (a, b) { return a - b; });
    if (scores.length) clauses.push('score is ' + scores.join(' or '));
    var rows = all(root, '[data-cxf-row]');
    if (rows.length) {
      var matchAll = !!root.querySelector('[data-cxf-match][value=all]:checked');
      var parts = rows.map(function (row) {
        var topic = row.querySelector('[data-cxf-topic]');
        var sent = row.querySelector('[data-cxf-sent]').value;
        var name = topic.selectedIndex >= 0 ? topic.options[topic.selectedIndex].text : 'Unknown topic';
        return name + ' is ' + (sent || 'mentioned');
      });
      clauses.push('(' + parts.join(matchAll ? ' AND ' : ' OR ') + ')');
    }
    activeFields(root).forEach(function (g) {
      all(g, '[data-cxf-ms]').forEach(function (ms) {
        var chosen = msChosen(ms);
        if (chosen.length) clauses.push(lower(ms.getAttribute('data-cxf-label')) + ' is ' + chosen.join(' or '));
      });
    });
    return clauses.join(' AND ');
  }

  function renumber(root) {
    all(root, '[data-cxf-row]').forEach(function (row, i) {
      all(row, '[name]').forEach(function (el) {
        el.name = el.name.replace(/\[rows\]\[[^\]]*\]/, '[rows][' + i + ']');
      });
      row.querySelector('[data-cxf-topic]').setAttribute('aria-label', 'Topic ' + (i + 1));
      row.querySelector('[data-cxf-sent]').setAttribute('aria-label', 'Sentiment for topic ' + (i + 1));
      row.querySelector('[data-cxf-remove]').setAttribute('aria-label', 'Remove topic ' + (i + 1));
    });
  }

  function update(root) {
    all(root, '[data-cxf-ms]').forEach(function (ms) {
      var chosen = msChosen(ms);
      var text = chosen.length === 0 ? 'All' : chosen.length <= 2 ? chosen.join(', ') : chosen.length + ' selected';
      var out = ms.querySelector('[data-cxf-ms-summary]');
      if (out) out.textContent = text;
    });
    all(root, '[data-cxf-more]').forEach(function (more) {
      var n = all(more, '[data-cxf-ms]').filter(function (ms) { return msChosen(ms).length > 0; }).length;
      var count = more.querySelector('[data-cxf-more-count]');
      if (count) count.textContent = String(n);
    });
    var add = root.querySelector('[data-cxf-add]');
    var tpl = root.querySelector('[data-cxf-row-template]');
    if (add && tpl) {
      var hasTopics = tpl.content.querySelectorAll('option').length > 0;
      add.disabled = !hasTopics || all(root, '[data-cxf-row]').length >= MAX_ROWS;
    }
    var s = sentence(root);
    var target = root.querySelector('[data-cxf-sentence]');
    if (target) {
      var lead = target.getAttribute('data-cxf-lead');
      var text2 = s ? (lead ? lead + ' ' + s : s) : (target.getAttribute('data-cxf-empty') || 'Any review.');
      if (target.textContent !== text2) target.textContent = text2;
    }
    root.dispatchEvent(new CustomEvent('cx:filter-change', { bubbles: true, detail: { sentence: s } }));
  }

  function addRow(root) {
    var tpl = root.querySelector('[data-cxf-row-template]');
    var list = root.querySelector('[data-cxf-rows]');
    if (!tpl || !list || all(root, '[data-cxf-row]').length >= MAX_ROWS) return;
    var i = all(root, '[data-cxf-row]').length;
    var html = tpl.innerHTML.replace(/__I__/g, String(i)).replace(/__N__/g, String(i + 1));
    var holder = document.createElement('div');
    holder.innerHTML = html.trim();
    var row = holder.firstElementChild;
    var used = all(root, '[data-cxf-topic]').map(function (s) { return s.value; });
    var topic = row.querySelector('[data-cxf-topic]');
    for (var k = 0; k < topic.options.length; k++) {
      if (used.indexOf(topic.options[k].value) === -1) { topic.selectedIndex = k; break; }
    }
    list.appendChild(row);
    renumber(root);
    update(root);
    topic.focus();
  }

  function removeRow(root, button) {
    var row = button.closest('[data-cxf-row]');
    var rows = all(root, '[data-cxf-row]');
    var idx = rows.indexOf(row);
    row.parentNode.removeChild(row);
    renumber(root);
    update(root);
    var left = all(root, '[data-cxf-row]');
    var next = left[idx] || left[idx - 1];
    if (next) next.querySelector('[data-cxf-topic]').focus();
    else { var add = root.querySelector('[data-cxf-add]'); if (add) add.focus(); }
  }

  function search(ms, input) {
    var q = lower(input.value).trim();
    var shown = 0;
    all(ms, '.pos-cxf-check').forEach(function (label) {
      var hit = !q || (label.getAttribute('data-cxf-text') || '').indexOf(q) !== -1;
      label.hidden = !hit;
      if (hit) shown++;
    });
    var none = ms.querySelector('[data-cxf-ms-nomatch]');
    if (none) none.hidden = !(q && shown === 0);
  }

  function init(root) {
    if (!root || root.getAttribute('data-cxf-ready') === '1') return;
    root.setAttribute('data-cxf-ready', '1');
    root.addEventListener('change', function (e) {
      if (e.target.hasAttribute && e.target.hasAttribute('data-cxf-survey')) switchSurvey(root);
      update(root);
    });
    root.addEventListener('input', function (e) {
      if (e.target.hasAttribute('data-cxf-ms-search')) search(e.target.closest('[data-cxf-ms]'), e.target);
    });
    root.addEventListener('click', function (e) {
      var t = e.target.closest('button');
      if (!t || !root.contains(t)) return;
      if (t.hasAttribute('data-cxf-add')) { e.preventDefault(); addRow(root); }
      else if (t.hasAttribute('data-cxf-remove')) { e.preventDefault(); removeRow(root, t); }
      else if (t.hasAttribute('data-cxf-ms-clear')) {
        e.preventDefault();
        var ms = t.closest('[data-cxf-ms]');
        all(ms, 'input[type=checkbox]').forEach(function (cb) { cb.checked = false; });
        update(root);
      }
    });
    root.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var ms = e.target.closest('[data-cxf-ms]');
      if (ms && ms.open) {
        e.preventDefault();
        ms.open = false;
        ms.querySelector('summary').focus();
      }
    });
    // Enter in a search box must not submit the host's form
    root.addEventListener('keypress', function (e) {
      if (e.key === 'Enter' && e.target.hasAttribute('data-cxf-ms-search')) e.preventDefault();
    });
    document.addEventListener('click', function (e) {
      all(root, '[data-cxf-ms][open]').forEach(function (ms) {
        if (!ms.contains(e.target)) ms.open = false;
      });
    });
    update(root);
  }

  function initAll() { all(document, '[data-cxf]').forEach(init); }

  window.pos.cxFilter = { init: init, initAll: initAll, sentence: sentence };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAll);
  else initAll();
})();
