// Settings → SLA and hours (progressive enhancement; the pages work without it).
// List: "New policy" and "Duplicate" open the New policy dialog as a modal
// instead of reloading the page with it open (?new=1). Editor: the hint under
// each target follows the field, its clock and the business hours as they are
// typed (the same rules as helpers/sla/duration_hint and helpers/sla/day_minutes),
// and "Unsaved changes" shows, with a warning before leaving, once the form
// differs from what was loaded.
(function () {
  const dialog = document.getElementById('sla-new');
  if (dialog && typeof dialog.showModal === 'function') {
    const form = dialog.querySelector('form');
    const name = form.elements.name;
    const copy = form.elements.copy_id;
    const radios = Array.from(form.querySelectorAll('input[name="start"]'));
    const defaultCopy = copy.value;
    let opener = null;
    const syncStart = () => {
      const blank = radios.some((radio) => radio.checked && radio.value === 'blank');
      copy.disabled = blank;
    };
    const open = (trigger) => {
      opener = trigger || document.activeElement;
      const copyId = trigger && trigger.dataset.copyId;
      radios.forEach((radio) => { radio.checked = radio.value === 'copy'; });
      copy.value = copyId || defaultCopy;
      name.value = copyId ? trigger.dataset.copyName : '';
      syncStart();
      if (dialog.open) dialog.close();
      dialog.showModal();
      name.focus();
      name.select();
    };
    document.querySelectorAll('[data-support-sla-new]').forEach((link) => {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        open(link);
      });
    });
    dialog.querySelectorAll('[data-support-dialog-close]').forEach((link) => {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        dialog.close();
      });
    });
    // a click on the backdrop (the dialog box itself, outside the form) closes it
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => { if (opener && opener.focus) opener.focus(); });
    form.addEventListener('change', (event) => { if (event.target.name === 'start') syncStart(); });
    // opened by the server (?new=1, or a refused create): the same dialog, as a modal
    if (dialog.open) {
      dialog.close();
      syncStart();
      dialog.showModal();
      name.focus();
    }
  }

  const editor = document.querySelector('[data-support-sla-editor]');
  if (!editor) return;
  const text = editor.dataset;
  // the server fills each form's %{count} with this stand-in number
  const COUNT = '999999';
  const plural = (key, count) => text[`${key}${count === 1 ? 'One' : 'Other'}`].replace(COUNT, count);

  // minutes of the most common opening window (ties: the longer one); 0 = none
  const dayMinutes = () => {
    const counts = new Map();
    let best = 0;
    let bestCount = 0;
    editor.querySelectorAll('[data-support-sla-open]').forEach((openField) => {
      const closeField = editor.querySelector(`[data-support-sla-close="${openField.dataset.supportSlaOpen}"]`);
      const toMinutes = (value) => {
        const match = /^(\d{2}):(\d{2})/.exec(value || '');
        return match ? Number(match[1]) * 60 + Number(match[2]) : null;
      };
      const from = toMinutes(openField.value);
      const to = toMinutes(closeField && closeField.value);
      if (from === null || to === null || to <= from) return;
      const length = to - from;
      const seen = (counts.get(length) || 0) + 1;
      counts.set(length, seen);
      if (seen > bestCount || (seen === bestCount && length > best)) {
        best = length;
        bestCount = seen;
      }
    });
    return best;
  };

  const hint = (raw, mode, workingDay) => {
    const value = String(raw).trim();
    if (value === '') return text.hintNone;
    const total = Math.floor(Number(value));
    if (!Number.isFinite(total) || total < 1) return '';
    let day = workingDay;
    let dayKey = 'hintWorkingDays';
    if (mode === 'calendar' || day < 1) {
      day = 1440;
      dayKey = 'hintDays';
    }
    const parts = [];
    let rest = total;
    if (total >= day) {
      parts.push(plural(dayKey, Math.floor(total / day)));
      rest = total % day;
    }
    const hours = Math.floor(rest / 60);
    rest %= 60;
    if (hours > 0) parts.push(plural('hintHours', hours));
    if (rest > 0) parts.push(text.hintMinutes.replace(COUNT, rest));
    return text.hintEquals.replace('__TEXT__', parts.join(' '));
  };

  const refresh = () => {
    const workingDay = dayMinutes();
    editor.querySelectorAll('[data-support-sla-day]').forEach((el) => { el.textContent = workingDay; });
    editor.querySelectorAll('[data-support-sla-day-help]').forEach((el) => {
      el.hidden = (el.dataset.supportSlaDayHelp === 'business') !== workingDay > 0;
    });
    editor.querySelectorAll('[data-support-sla-target]').forEach((field) => {
      const modeField = editor.querySelector(`[data-support-sla-mode="${field.dataset.supportSlaTarget}"]`);
      const note = document.getElementById(`${field.id}-hint`);
      if (note) note.textContent = hint(field.value, modeField ? modeField.value : 'business', workingDay);
    });
  };

  const state = () => {
    const data = new FormData(editor);
    data.delete('authenticity_token');
    return new URLSearchParams(data).toString();
  };
  const loaded = state();
  const dirtyNote = editor.querySelector('[data-support-sla-dirty] > span');
  let dirty = false;
  let leaving = false;
  const track = () => {
    dirty = state() !== loaded;
    if (dirtyNote) dirtyNote.hidden = !dirty;
  };
  editor.addEventListener('input', () => { refresh(); track(); });
  editor.addEventListener('change', () => { refresh(); track(); });
  // a form the desk's validation stops never gets here (it stops the event first)
  editor.addEventListener('submit', (event) => { leaving = !event.defaultPrevented; });
  window.addEventListener('beforeunload', (event) => {
    if (!dirty || leaving) return;
    event.preventDefault();
    event.returnValue = '';
  });
  refresh();
})();
