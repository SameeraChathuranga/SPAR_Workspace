/* SPAR Workplace – interaction polish for every look (3.16), designed with the Electric Obsidian skin
   (css/spar-obsidian.css). Behaviour only, no change to data, routes or permissions:
     • Report menus (<details class="sr-menu">): menu roles, close on outside click / Escape / Tab, arrow keys,
       flip up or to the left near the edge of the screen, one menu open at a time
     • a thin line at the top of the window while a request to the server is under way (indeterminate –
       it shows that something is happening, never a made-up percentage; the background poll is ignored)
     • "Loading…" placeholders inside the page are drawn as skeleton lines (the text stays for screen readers) */
(function () {
  'use strict';
  const MENU = 'details.sr-menu';
  const items = d => Array.from(d.querySelectorAll(':scope > div > button:not([disabled])'));

  /* ---------------------------------------------------------------- report menus */
  function prepare(d) {
    if (d.dataset.eo) return; d.dataset.eo = '1';
    const s = d.querySelector(':scope > summary'), box = d.querySelector(':scope > div');
    if (!s || !box) return;
    if (!box.id) box.id = 'eoMenu' + Math.random().toString(36).slice(2, 8);
    s.setAttribute('aria-haspopup', 'menu'); s.setAttribute('aria-controls', box.id); s.setAttribute('aria-expanded', d.open ? 'true' : 'false');
    box.setAttribute('role', 'menu'); box.setAttribute('aria-label', (s.textContent || 'Report').trim());
    items(d).forEach(b => { b.setAttribute('role', 'menuitem'); b.tabIndex = -1; });
  }
  function place(d) {
    const s = d.querySelector(':scope > summary'), box = d.querySelector(':scope > div'); if (!s || !box) return;
    d.classList.remove('eo-up', 'eo-left');
    const r = s.getBoundingClientRect(), mh = box.offsetHeight || 160, mw = box.offsetWidth || 220;
    if (r.bottom + mh + 12 > window.innerHeight && r.top - mh - 12 > 0) d.classList.add('eo-up');
    if (r.right - mw < 8) d.classList.add('eo-left');
  }
  function closeAll(except) { document.querySelectorAll(MENU + '[open]').forEach(d => { if (d !== except) d.open = false; }); }
  let viaKey = false;
  document.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { viaKey = true; setTimeout(() => { viaKey = false; }, 300); } }, true);
  document.addEventListener('pointerdown', () => { viaKey = false; }, true);
  document.addEventListener('toggle', e => {
    const d = e.target; if (!(d instanceof HTMLDetailsElement) || !d.matches(MENU)) return;
    prepare(d);
    const s = d.querySelector(':scope > summary'); if (s) s.setAttribute('aria-expanded', d.open ? 'true' : 'false');
    if (d.open) { closeAll(d); place(d); if (viaKey) { const f = items(d)[0]; if (f) f.focus(); } }
  }, true);
  document.addEventListener('pointerdown', e => { const open = document.querySelectorAll(MENU + '[open]'); if (!open.length) return; open.forEach(d => { if (!d.contains(e.target)) d.open = false; }); }, true);
  document.addEventListener('keydown', e => {
    const d = e.target.closest && e.target.closest(MENU); if (!d) return;
    prepare(d);
    const list = items(d), i = list.indexOf(document.activeElement), s = d.querySelector(':scope > summary');
    if (e.key === 'Escape' && d.open) { e.preventDefault(); d.open = false; if (s) s.focus(); return; }
    if (e.key === 'Tab' && d.open && i >= 0) { d.open = false; return; }
    if (!list.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!d.open) { d.open = true; setTimeout(() => (e.key === 'ArrowUp' ? list[list.length - 1] : list[0]).focus(), 0); return; }
      const n = i < 0 ? (e.key === 'ArrowDown' ? 0 : list.length - 1) : (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
      list[n].focus();
    } else if ((e.key === 'Home' || e.key === 'End') && d.open) { e.preventDefault(); (e.key === 'Home' ? list[0] : list[list.length - 1]).focus(); }
  });
  window.addEventListener('resize', () => document.querySelectorAll(MENU + '[open]').forEach(place), { passive: true });

  /* ---------------------------------------------------------------- request line */
  let bar = null, open = 0, timer = 0;
  const show = on => {
    if (!bar) { bar = document.createElement('div'); bar.id = 'eoBar'; bar.setAttribute('aria-hidden', 'true'); document.body.appendChild(bar); }
    bar.classList.toggle('on', on);
  };
  const quiet = url => /\/api\/(changes|status)\b/.test(url);
  if (window.fetch) {
    const base = window.fetch;
    window.fetch = function (input) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const track = /\/api\//.test(url) && !quiet(url);
      if (!track) return base.apply(this, arguments);
      open++; if (open === 1) { clearTimeout(timer); timer = setTimeout(() => { if (open > 0) show(true); }, 250); }
      const done = () => { open = Math.max(0, open - 1); if (!open) { clearTimeout(timer); show(false); } };
      const p = base.apply(this, arguments); p.then(done, done); return p;
    };
  }

  /* ---------------------------------------------------------------- skeleton for "Loading…" placeholders */
  const SK = '<div class="eo-loading" aria-hidden="true"><span class="eo-skel h"></span><span class="eo-skel w8"></span><span class="eo-skel w6"></span><span class="eo-skel"></span></div>';
  function dress(root) {
    (root.matches && root.matches('.empty') ? [root] : Array.from(root.querySelectorAll ? root.querySelectorAll('.empty') : [])).forEach(el => {
      if (el.dataset.eoSk || !/^\s*Loading\b/i.test(el.textContent || '')) return;
      el.dataset.eoSk = '1'; const t = el.textContent.trim();
      el.innerHTML = SK + `<span class="eo-sr" role="status">${t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</span>`;
      el.style.textAlign = 'left'; el.style.padding = '0';
    });
  }
  function watch() {
    const c = document.getElementById('content'); if (!c || !window.MutationObserver) return;
    new MutationObserver(list => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) dress(n); }).observe(c, { childList: true, subtree: true });
    dress(c);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else watch();
})();
