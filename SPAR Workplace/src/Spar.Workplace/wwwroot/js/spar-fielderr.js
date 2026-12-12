/* spar-fielderr.js - whole system: when a save or next step fails because something required is missing,
   the message still pops up, and in the form itself every required field that is still empty is highlighted
   with a short hint under it saying what to enter. Nothing is shown until an error happens; a hint disappears
   as soon as that field is filled in. Works for pop-up forms, full-page forms and step-by-step forms (only the
   fields on screen are checked). Other scripts may call sparFieldError(elementOrId, message) for a specific field. */
(function () {
  'use strict';
  if (typeof toast !== 'function') return;
  const VALIDATION = /requir|complete|enter |choose|select|pick|give |fill|missing|attach|tick|provide|describe|add at least|at least one|cannot be (empty|blank)|is needed|are needed|mandatory|please/i;
  const visible = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const textOf = el => (el ? el.textContent : '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();

  // the form the person is working in: the top pop-up if one is open, otherwise the page
  function activeRoot() {
    const ov = [...document.querySelectorAll('#modalRoot .overlay')].filter(visible).pop();
    return (ov && ov.querySelector('.modal')) || document.getElementById('content');
  }
  const isEmpty = el => {
    if (el.type === 'file') return !el.files || !el.files.length;
    if (el.type === 'checkbox' || el.type === 'radio') return false;
    return String(el.value == null ? '' : el.value).trim() === '';
  };
  function hintFor(wrap, ctl, label) {
    const q = label ? `“${label}”` : 'this field';
    if (!ctl) {
      if (wrap.querySelector('[aria-pressed]')) return `Choose one of the options above.`;
      if (wrap.querySelector('input[type=radio]')) return wrap.querySelector('input[type=checkbox]') ? `Choose one from the list, or tick the box if it is not listed.` : `Choose one option for ${q}.`;
      if (wrap.querySelector('input[type=checkbox]')) return `Tick at least one option for ${q}.`;
      return `${q} is required.`;
    }
    if (ctl.type === 'file') return 'Attach at least one file (photo, screenshot or PDF).';
    if (ctl.tagName === 'SELECT') return `Choose a value for ${q} from the list.`;
    if (ctl.type === 'date' || ctl.type === 'datetime-local') return `Pick the date for ${q}.`;
    if (ctl.type === 'number') return `Enter a number for ${q}.`;
    if (ctl.type === 'email') return `Enter an email address, e.g. name@spar.lk`;
    const ph = String(ctl.placeholder || '').trim(), ex = ph.match(/e\.g\.?\s*(.+)$/i);
    const low = s => s.charAt(0).toLowerCase() + s.slice(1);
    if (ctl.tagName === 'TEXTAREA') return ex ? `Fill in ${q}, e.g. ${ex[1]}` : ph ? `Tell us: ${low(ph)}` : `Fill in ${q}.`;
    if (!ph || /^(select|search|find|type to)/i.test(ph)) return `Fill in ${q}.`;
    return ex ? `Fill in ${q}, e.g. ${ex[1]}` : `Fill in ${q} (${low(ph)}).`;
  }
  // the box that holds a field and its label (custom dropdowns wrap the control in extra elements)
  function wrapOf(c, root) {
    let w = c.parentElement;
    while (w && w !== root && !w.matches('.fset, fieldset') && ![...w.children].some(x => x.matches('label.f, span.f, legend'))) w = w.parentElement;
    return w && w !== root ? w : c.parentElement;
  }
  const ssSelect = c => c.tagName === 'SELECT' && c.parentElement && !!c.parentElement.querySelector('.ss-btn');
  function mark(wrap, ctl, label, msg) {
    if (!wrap || wrap.classList.contains('fe-bad')) return false;
    wrap.classList.add('fe-bad');
    if (ctl) { ctl.classList.add('err'); ctl.setAttribute('aria-invalid', 'true'); }
    const h = document.createElement('div'); h.className = 'fe-hint'; h.setAttribute('role', 'alert');
    h.textContent = msg || hintFor(wrap, ctl, label);
    wrap.appendChild(h);
    if (ctl) { if (!h.id) h.id = 'fe' + Math.random().toString(36).slice(2, 8); ctl.setAttribute('aria-describedby', h.id); }
    return true;
  }
  const clear = wrap => { if (!wrap) return; wrap.classList.remove('fe-bad'); wrap.querySelectorAll('.fe-hint').forEach(h => h.remove()); wrap.querySelectorAll('.err[aria-invalid]').forEach(c => { c.classList.remove('err'); c.removeAttribute('aria-invalid'); }); };

  // required fields: a label (or legend) carrying the red star, or a control marked required / already flagged by the form
  function requiredWraps(root, anyVis) {
    const out = [], seen = wrap => out.some(x => x.wrap === wrap || x.wrap.contains(wrap) || wrap.contains(x.wrap));
    root.querySelectorAll('label.f, span.f, legend').forEach(lab => {
      if (!lab.querySelector('.req')) return;
      const wrap = lab.parentElement;
      if (!wrap || (!anyVis && !visible(wrap)) || seen(wrap)) return;
      out.push({ wrap, label: textOf(lab) });
    });
    root.querySelectorAll('[required], .inp.err').forEach(c => {
      if (!anyVis && !visible(c) && !ssSelect(c)) return;
      const wrap = wrapOf(c, root); if (!wrap || seen(wrap)) return;
      const lab = [...wrap.children].find(x => x.matches('label.f, span.f, legend')); out.push({ wrap, label: textOf(lab) });
    });
    return out;
  }
  function missingIn(w, anyVis) {
    const wrap = w.wrap;
    if (wrap.matches('fieldset, .fset')) {
      const f = [...wrap.querySelectorAll('input[type=file]')];   // attachment box: the file picker is what is required
      if (f.length) return f.every(isEmpty) ? f[0] : null;
      const radios = wrap.querySelectorAll('input[type=radio]');   // pick-one list (e.g. the affected device), unless a box such as "not found" is ticked
      if (radios.length) return [...radios].some(r => r.checked) || [...wrap.querySelectorAll('input[type=checkbox]')].some(c => c.checked) ? null : 'group';
      return null;
    }
    const pressedFirst = wrap.querySelectorAll('[aria-pressed]');   // a choice of buttons (any extra list in the box is optional)
    if (pressedFirst.length) return [...pressedFirst].some(b => b.getAttribute('aria-pressed') === 'true') ? null : 'group';
    const ctls = [...wrap.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]), select, textarea')]
      .filter(c => !c.disabled && !c.classList.contains('ss-q') && (anyVis || visible(c) || ssSelect(c)));
    if (ctls.length) return ctls.every(isEmpty) ? ctls[0] : null;
    const pressed = wrap.querySelectorAll('[aria-pressed]');
    if (pressed.length) return [...pressed].some(b => b.getAttribute('aria-pressed') === 'true') ? null : 'group';
    const boxes = wrap.querySelectorAll('input[type=checkbox], input[type=radio]');
    if (boxes.length) return [...boxes].some(b => b.checked) ? null : 'group';
    return null;
  }
  function markMissing(root, msg) {
    if (!root) return 0;
    root.querySelectorAll('.fe-bad').forEach(clear);
    let n = 0, first = null;
    requiredWraps(root).forEach(w => {
      const m = missingIn(w); if (!m) return;
      if (mark(w.wrap, m === 'group' ? null : m, w.label)) { n++; first = first || w.wrap; }
    });
    // a field named in the message is highlighted even when it is not starred
    if (msg) root.querySelectorAll('label.f').forEach(lab => {
      const t = textOf(lab); if (t.length < 4 || !visible(lab)) return;
      if (msg.toLowerCase().includes(t.toLowerCase())) {
        const c = lab.htmlFor ? root.querySelector('#' + CSS.escape(lab.htmlFor)) : lab.parentElement.querySelector('.inp');
        if (c && isEmpty(c) && mark(lab.parentElement, c, t)) { n++; first = first || lab.parentElement; }
      }
    });
    // step-by-step forms: nothing missing on this step, so go back to the step that holds the missing field
    if (!n && !markMissing.jumping) {
      const steps = [...root.querySelectorAll('.hx-step[data-step]')];
      const hit = steps.find(s => requiredWraps(s, true).some(w => missingIn(w, true)));
      if (hit && typeof HDF !== 'undefined' && HDF && typeof render === 'function') {
        try { if (typeof hdfKeep === 'function') hdfKeep(); } catch (e) { /* form already gone */ }
        HDF.step = +hit.dataset.step; render();
        markMissing.jumping = true;
        try { return markMissing(activeRoot(), msg); } finally { markMissing.jumping = false; }
      }
    }
    if (first) { try { first.scrollIntoView({ block: 'center', behavior: 'smooth' }); const c = first.querySelector('.ss-btn, .inp:not([type=hidden]), [aria-pressed]'); if (c) c.focus({ preventScroll: true }); } catch (e) { /* older browser */ } }
    return n;
  }

  const baseToast = toast;
  toast = function (msg, kind) {
    const r = baseToast.apply(this, arguments);
    if ((kind === 'err' || kind === 'warn') && VALIDATION.test(String(msg || ''))) {
      const root = activeRoot(), m = String(msg);
      setTimeout(() => { try { markMissing(root, m); } catch (e) { console.error(e); } }, 0);
    }
    return r;
  };
  window.sparFieldError = (el, msg) => {
    const c = typeof el === 'string' ? document.getElementById(el) : el; if (!c) return;
    const wrap = c.closest('.fset') || c.parentElement; const lab = wrap && wrap.querySelector('label.f, span.f, legend');
    clear(wrap); mark(wrap, c, textOf(lab), msg);
  };
  window.sparMarkMissing = (root, msg) => markMissing(root || activeRoot(), msg);

  // the hint goes away as soon as the field is filled in
  const onFix = e => { const w = e.target.closest && e.target.closest('.fe-bad'); if (!w) return; if (e.target.type === 'file' ? e.target.files.length : !isEmpty(e.target) || e.target.type === 'checkbox' || e.target.type === 'radio') clear(w); };
  document.addEventListener('input', onFix, true);
  document.addEventListener('change', onFix, true);
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('.fe-bad [aria-pressed]'); if (b) clear(b.closest('.fe-bad')); }, true);

  const css = document.createElement('style');
  css.textContent = `.fe-bad .inp,.fe-bad .ss-btn,.fe-bad .gc-area,.inp.err{border-color:var(--red,#C62828)!important;box-shadow:0 0 0 3px rgba(228,37,58,.16)}
  .fe-bad>label.f,.fe-bad>span.f,.fe-bad>legend{color:var(--red,#C62828)}
  .fe-hint{display:flex;gap:6px;align-items:flex-start;margin-top:5px;font-size:12.5px;line-height:1.35;color:var(--red,#C62828);font-weight:600;animation:feIn .2s ease both}
  .fe-hint::before{content:"!";flex:none;width:16px;height:16px;border-radius:50%;background:var(--red,#C62828);color:#fff;font-size:11px;font-weight:800;display:grid;place-items:center;margin-top:1px}
  .fe-bad{animation:feShake .32s ease}
  @keyframes feIn{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:none}}
  @keyframes feShake{20%{transform:translateX(-4px)}40%{transform:translateX(4px)}60%{transform:translateX(-2px)}80%{transform:translateX(2px)}}
  @media (prefers-reduced-motion:reduce){.fe-bad,.fe-hint{animation:none}}`;
  document.head.appendChild(css);
})();
