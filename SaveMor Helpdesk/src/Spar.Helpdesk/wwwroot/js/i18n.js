/* Language support: English, Sinhala and Tamil.
   Screens are written in English; this layer translates every text, placeholder, tooltip and label as it appears
   (a MutationObserver on the page), using the dictionaries registered with SparI18n.add() / .pattern().
   Anything without a translation stays in English, and text people type (messages, descriptions) is never touched.
   The choice is remembered on the device. Shared by the SaveMor helpdesk (js/i18n.js) and the corporate system
   (js/spar-i18n.js) – keep both copies identical. */
(function (root) {
  'use strict';
  const KEY = 'spar.lang';
  const LANGS = { en: { name: 'English', short: 'EN' }, si: { name: 'සිංහල', short: 'සිං' }, ta: { name: 'தமிழ்', short: 'த' } };
  let lang = 'en';
  try { const s = localStorage.getItem(KEY); if (s && LANGS[s]) lang = s; } catch (e) { /* private mode: English */ }
  const D = { en: new Map(), si: new Map(), ta: new Map() }, P = { en: [], si: [], ta: [] };
  // wording changes made by an administrator (any language, English too): checked before the dictionaries
  const O = { en: new Map(), si: new Map(), ta: new Map() };
  const active = () => lang !== 'en' || O.en.size > 0;
  const norm = s => String(s).replace(/\s+/g, ' ').trim();
  let skipSel = 'script,style,textarea,code,pre,[contenteditable="true"],[data-no-i18n]';
  let scope = null; // optional function(element) -> false to leave a part of the page alone, 'o' for administrator wording changes only
  let onlyO = false; // true while a part of the page that takes only the administrator's wording changes is translated

  function lookup(n) {
    let r = O[lang].get(n);
    if (r != null) return r;
    if (onlyO) return null;
    r = D[lang].get(n);
    if (r != null) return r;
    for (const [re, fn] of P[lang]) { const m = n.match(re); if (m) return typeof fn === 'function' ? fn(m, t) : fn.replace(/\$(\d)/g, (x, i) => m[+i] == null ? '' : t(m[+i])); }
    if (n.endsWith('…')) { const b = lookup(n.slice(0, -1).trim()); if (b != null) return b + '…'; }
    if (n.endsWith(':')) { const b = lookup(n.slice(0, -1).trim()); if (b != null) return b + ':'; }
    if (n.endsWith('.') && !n.endsWith('..')) { const b = D[lang].get(n.slice(0, -1)); if (b != null) return b + '.'; }
    for (const sep of [' · ', ' › ']) {
      if (n.includes(sep)) { const parts = n.split(sep), tr = parts.map(p => lookup(p.trim())); if (tr.some(x => x != null)) return parts.map((p, i) => tr[i] != null ? tr[i] : p).join(sep); }
    }
    return null;
  }
  /** Translates one English text (keeps surrounding spaces); returns it unchanged when there is no translation. */
  // English texts shown in Sinhala or Tamil without a translation, for Admin › Translations
  const MISSING_KEY = 'spar.i18n.missing'; let missing = null;
  function recordMissing(n) { if (lang === 'en' || !/[A-Za-z]{3}/.test(n) || n.length > 200) return; try { if (!missing) missing = new Set(JSON.parse(localStorage.getItem(MISSING_KEY) || '[]')); if (missing.has(n) || missing.size > 1500) return; missing.add(n); localStorage.setItem(MISSING_KEY, JSON.stringify([...missing])); } catch (e) { /* no storage */ } }
  function t(s) {
    if (!active() || s == null) return s;
    const str = String(s), n = norm(str);
    if (!n || !/[A-Za-z]/.test(n)) return str;
    const r = lookup(n);
    if (r == null) { recordMissing(n); return str; }
    return str.match(/^\s*/)[0] + r + str.match(/\s*$/)[0];
  }
  const ATTRS = ['placeholder', 'title', 'aria-label'];
  // A sentence with bold or italic words is one dictionary entry written with the tags, e.g.
  // "Open the link in <b>Chrome</b>." – so each language can use its own word order. Other inline elements
  // (icons, links, line breaks) are written {0}, {1}… and kept as they are.
  const BLOCKS = new Set(['P', 'LI', 'DIV', 'SPAN', 'LABEL', 'H1', 'H2', 'H3', 'H4', 'DD', 'DT', 'TD', 'SMALL', 'A', 'BUTTON', 'SUMMARY', 'B']);
  const FMT = { B: 'b', STRONG: 'b', I: 'i', EM: 'i' };
  const INLINE = new Set(['B', 'STRONG', 'I', 'EM', 'BR', 'SVG', 'A', 'SPAN', 'CODE', 'IMG']);
  function sentence(e) {
    if (!BLOCKS.has(e.tagName) || !e.firstElementChild) return false;
    let key = '', hasText = false; const keep = [];
    for (const c of e.childNodes) {
      if (c.nodeType === 3) { key += c.data; if (c.data.trim()) hasText = true; }
      else if (c.nodeType === 1) {
        if (!INLINE.has(c.tagName.toUpperCase())) return false;
        const f = FMT[c.tagName];
        if (f && !c.firstElementChild) key += `<${f}>${c.textContent}</${f}>`;
        else { key += `{${keep.length}}`; keep.push(c); }
      }
    }
    if (!hasText) return false;
    const n = norm(key), r = O[lang].get(n) ?? (onlyO ? null : D[lang].get(n));
    if (r == null) return false;
    const frag = document.createDocumentFragment();
    for (const part of r.split(/(<b>[^<]*<\/b>|<i>[^<]*<\/i>|\{\d+\})/)) {
      if (!part) continue;
      let m;
      if ((m = part.match(/^<(b|i)>([^<]*)<\/\1>$/))) { const x = document.createElement(m[1]); x.textContent = m[2]; frag.appendChild(x); }
      else if ((m = part.match(/^\{(\d+)\}$/)) && keep[+m[1]]) { const k = keep[+m[1]]; if (k.nodeType === 1) element(k); frag.appendChild(k); }
      else frag.appendChild(document.createTextNode(part));
    }
    const lead = key.match(/^\s*/)[0];
    e.textContent = ''; if (lead) e.appendChild(document.createTextNode(lead)); e.appendChild(frag);
    return true;
  }
  function element(e) {
    const sc = scope ? scope(e) : true;
    if (e.hasAttribute('data-no-i18n') || sc === false) return;
    const was = onlyO; onlyO = sc === 'o';
    try { elementIn(e); } finally { onlyO = was; }
  }
  function elementIn(e) {
    // hints and tooltips are translated even on boxes whose content people type (textarea)
    for (const a of ATTRS) { const v = e.getAttribute(a); if (v) { const x = t(v); if (x !== v) e.setAttribute(a, x); } }
    if (e.matches(skipSel)) return;
    if (e.tagName === 'OPTGROUP' && e.label) { const x = t(e.label); if (x !== e.label) e.label = x; }
    if (sentence(e)) return;
    for (let c = e.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) { const v = c.data; if (v.trim()) { const x = t(v); if (x !== v) c.data = x; } }
      else if (c.nodeType === 1) element(c);
    }
  }
  /** Translates a part of the page (the observer does this automatically for anything added). */
  function translate(node) {
    if (!active() || !node) return;
    if (node.nodeType === 3) {
      const p = node.parentElement, sc = p && scope ? scope(p) : true;
      if (p && !p.closest(skipSel) && sc !== false) { const was = onlyO; onlyO = sc === 'o'; try { const x = t(node.data); if (x !== node.data) node.data = x; } finally { onlyO = was; } }
      return;
    }
    if (node.nodeType === 1 && (!node.parentElement || !node.parentElement.closest(skipSel))) element(node);
  }
  let observer = null, started = false;
  function start() {
    started = true;
    document.documentElement.lang = lang === 'en' ? 'en' : lang;
    document.documentElement.classList.add('lang-' + lang);
    if (!active() || observer) return;
    translate(document.body);
    observer = new MutationObserver(muts => { for (const m of muts) for (const n of m.addedNodes) translate(n); });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  // after every script (and so every dictionary) has loaded
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else setTimeout(start, 0);

  root.SparI18n = {
    stats() { let m = []; try { m = JSON.parse(localStorage.getItem(MISSING_KEY) || '[]'); } catch (e) { /* no storage */ } const keys = new Set([...D.si.keys(), ...D.ta.keys()]); return { keys: keys.size, si: D.si.size, ta: D.ta.size, missing: m }; },
    clearMissing() { missing = new Set(); try { localStorage.removeItem(MISSING_KEY); } catch (e) { /* no storage */ } },
    langs: LANGS,
    get lang() { return lang; },
    /** Saves the language on this device and reloads the page in it. */
    set(l) { if (!LANGS[l] || l === lang) return; try { localStorage.setItem(KEY, l); } catch (e) { /* not saved */ } location.reload(); },
    add(l, obj) { for (const [k, v] of Object.entries(obj)) D[l].set(norm(k), v); },
    /** Wording changes [{ from, en, si, ta }]. Returns true when something changed (the caller redraws the screen). */
    setOverrides(items) {
      const sig = JSON.stringify(items || []); if (sig === this._ov) return false; this._ov = sig;
      for (const l in O) O[l].clear();
      for (const x of items || []) { const k = norm(x.from || ''); if (!k) continue; for (const l of ['en', 'si', 'ta']) if (x[l] && String(x[l]).trim()) O[l].set(k, String(x[l]).trim()); }
      if (started && active()) { if (!observer) start(); else translate(document.body); }
      return true;
    },
    pattern(l, re, fn) { P[l].push([re, fn]); },
    t, translate,
    skip(sel) { skipSel += ',' + sel; },
    setScope(fn) { scope = fn; },
    /** Buttons for choosing the language: [EN] [සිංහල] [தமிழ்]. Each button has data-lang. */
    pickerHtml(cls) { return `<div class="lang-pick ${cls || ''}" role="group" aria-label="Language" data-no-i18n>${Object.entries(LANGS).map(([k, v]) => `<button type="button" data-lang="${k}" lang="${k}" aria-pressed="${k === lang}">${v.name}</button>`).join('')}</div>`; },
  };
  // any element with data-lang switches the language
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-lang]'); if (b && b.closest('.lang-pick')) { e.preventDefault(); e.stopPropagation(); root.SparI18n.set(b.dataset.lang); } }, true);
})(typeof window !== 'undefined' ? window : globalThis);
