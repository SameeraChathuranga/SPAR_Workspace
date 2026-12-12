/* Appearance and theme – shared by the SaveMor helpdesk (js/theme.js) and the corporate system (js/spar-theme-core.js);
   keep both copies identical. An administrator chooses the look for everyone (Administration › Appearance and theme);
   the choice is applied as attributes on <html> (data-ui, data-glass, data-wall, data-mode, data-radius, data-text)
   that the style sheets use, and remembered on each device so the next start shows it straight away. */
(function (root) {
  'use strict';
  const DEF = { style: 'glass', glass: 'medium', wallpaper: 'brand', mode: 'auto', radius: 'round', text: 'normal', topbar: 'compact' };
  const LABEL = { style: 'Style', glass: 'Glass strength', wallpaper: 'Background', mode: 'Light or dark', radius: 'Corners', text: 'Text size', topbar: 'Top bar buttons' };
  const OPT = {
    style: [['glass', 'Glass (iOS style)', 'Frosted, see-through bars, menus and panels over a soft colour background'], ['classic', 'Classic', 'Solid panels – the original look']],
    glass: [['light', 'Light', 'Clear panels; blur only on bars and dialogs – best for older PCs and phones'], ['medium', 'Medium', 'Balanced look and speed'], ['strong', 'Strong', 'Very see-through, with a deep blur']],
    wallpaper: [['brand', 'Brand colours', 'A soft glow of the brand colours behind the glass'], ['soft', 'Soft neutral', 'A calm grey-blue background'], ['plain', 'Plain', 'One background colour']],
    mode: [['auto', 'Automatic', 'Follows the light or dark setting of each phone or PC'], ['light', 'Light', 'Always light'], ['dark', 'Dark', 'Always dark']],
    radius: [['round', 'Rounded', 'Soft, rounded corners like iOS'], ['standard', 'Standard', 'Smaller corners']],
    text: [['normal', 'Normal', 'Standard text size'], ['large', 'Large', 'Bigger text, easier to read']],
    topbar: [['compact', 'Compact', 'Small buttons with short names; saving shown as an animated icon'], ['icons', 'Icons only', 'Just the icons – the most room for the page'], ['full', 'Full names', 'Buttons with their full names']],
  };
  // extra looks a page can switch on with <script ... data-extra="store">: the "Store night" style and the animated
  // store-scene background (styled by the corporate css/spar-theme.css; the scene itself is drawn by js/spar-theme.js)
  // An entry may also be a list of options. "SPAR Workplace" is the clean business look (css/spar-workplace.css).
  const EXTRA = { store: { style: [['obsidian', 'Electric Obsidian', 'Premium dark look – obsidian surfaces, electric cyan accents and fine circuit lines (always dark)'], ['workplace', 'SPAR Workplace', 'Clean business look – white cards with soft shadows, SPAR green accents and calm motion'], ['store', 'Store night', 'Deep green, rounded cards and soft motion – the store-support look']], wallpaper: ['scene', 'Animated store scene', 'A quiet animated shop scene behind the pages (still for "reduce motion")'] } };
  function addExtras(list) { String(list || '').split(/[\s,]+/).filter(x => EXTRA[x]).forEach(x => { for (const k in EXTRA[x]) { const e = EXTRA[x][k]; (Array.isArray(e[0]) ? e.slice().reverse() : [e]).forEach(o => { if (!OPT[k].some(y => y[0] === o[0])) OPT[k].unshift(o); }); } }); }
  const norm = t => { const o = Object.assign({}, DEF); if (t) for (const k in DEF) if (OPT[k].some(x => x[0] === t[k])) o[k] = t[k]; return o; };
  function apply(t, cacheKey) {
    const o = norm(t), h = document.documentElement;
    // "Electric Obsidian" is a skin on top of the SPAR Workplace layout: same structure and features, its own dark palette
    if (o.style === 'obsidian') o.mode = 'dark';
    if (o.style === 'obsidian') { h.dataset.skin = 'obsidian'; h.setAttribute('data-theme', 'dark'); } else delete h.dataset.skin;
    h.dataset.ui = o.style === 'obsidian' ? 'workplace' : o.style; h.dataset.glass = o.glass; h.dataset.wall = o.wallpaper; h.dataset.mode = o.mode; h.dataset.radius = o.radius; h.dataset.text = o.text; h.dataset.topbar = o.topbar;
    const meta = document.querySelector('meta[name="color-scheme"]') || document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'color-scheme' }));
    meta.content = o.mode === 'auto' ? 'light dark' : o.mode;
    if (cacheKey) try { localStorage.setItem(cacheKey, JSON.stringify(o)); } catch (e) { /* not saved on this device */ }
    return o;
  }
  const cached = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /** The choice cards for the admin page. Radio inputs are named th_<option>; attrs is added to every input (e.g. a change handler). */
  function formHtml(cur, attrs) {
    const o = norm(cur);
    return `<div class="th-form">${Object.keys(DEF).map(k => `<fieldset class="th-group" data-k="${k}"><legend>${esc(LABEL[k])}</legend><div class="th-opts">${OPT[k].map(([v, l, d]) =>
      `<label class="th-opt"><input type="radio" name="th_${k}" value="${v}" ${o[k] === v ? 'checked' : ''} ${attrs || ''}><span class="th-sw th-sw-${k}-${v}" aria-hidden="true"></span><span class="th-tx"><b>${esc(l)}</b><small>${esc(d)}</small></span></label>`).join('')}</div></fieldset>`).join('')}</div>`;
  }
  const read = box => { const o = {}; for (const k in DEF) { const r = box.querySelector(`input[name="th_${k}"]:checked`); if (r) o[k] = r.value; } return norm(o); };
  root.SparTheme = { DEF, OPT, LABEL, norm, apply, cached, formHtml, read, addExtras };
  // <script src="…theme.js" data-cache="key"> in <head>: show the last known look at once (before the page is drawn)
  const cs = typeof document !== 'undefined' && document.currentScript;
  if (cs && cs.dataset.extra) addExtras(cs.dataset.extra);
  if (cs && cs.dataset.cache) { root.SparTheme.cacheKey = cs.dataset.cache; apply(cached(cs.dataset.cache)); }
})(typeof window !== 'undefined' ? window : globalThis);
