/* SPAR Central – sign-in page (2026-12-06). Loaded after spar-lists.js; works on the page drawn by server-adapter.js and
   dressed by spar-theme.js. The form, its ids and the sign-in request are unchanged; branding texts from Administration ›
   Branding and wording still win.
   • Brand side: SPAR Central with its subtitle on its own line, the high-resolution logo, four feature chips that match
     the platform (people and access, assets and licences, helpdesk and service, requests and approvals).
   • Form: “Show password”, a Caps Lock warning, the user name field focused, and – when a link was opened – a note
     saying which screen opens after signing in.
   • Footer: version and site (live / test) from the public api/status.
   • Browser tab title “Sign in · SPAR Central”; on phones the TEST SITE label no longer covers the form. */
(function () {
  'use strict';
  if (typeof renderLogin !== 'function') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const SUB = 'Enterprise Lifecycle, Asset & Service Management Platform';
  const I = {
    people: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.6c1.9.6 3.2 2.4 3.5 5.4"/></svg>',
    asset: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
    help: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.4"/><path d="M12 15.5v.01"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M9 11l3 3 8-8"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/></svg>',
    eye: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7c1.8 0 3.4-.5 4.8-1.3"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>'
  };
  let STATUS = null;

  function dress() {
    const el = document.getElementById('login'); if (!el || el.classList.contains('hidden') || !el.querySelector('#pwForm')) return;
    document.title = (document.getElementById('testSiteBar') ? '[TEST] ' : '') + 'Sign in · SPAR Central';
    const brand = el.querySelector('.login-brand');
    if (brand && !brand.dataset.sc) {
      brand.dataset.sc = '1';
      const logo = brand.querySelector('.logo-plate img'); if (logo) logo.src = new URL('img/spar-logo-print.jpg', location.href).href;
      const eye = brand.querySelector('.lg-eye'); if (eye) eye.remove();
      const h1 = brand.querySelector('h1');
      if (h1 && !brand.querySelector('.lg-sub')) h1.insertAdjacentHTML('afterend', `<p class="lg-sub">${SUB}</p>`);
      // the description no longer repeats the subtitle (a description typed in Branding stays as it is)
      const p = h1 && h1.parentElement.querySelector(':scope > p:not(.lg-sub)');
      if (p && p.textContent.startsWith(SUB + '. ')) p.textContent = p.textContent.slice(SUB.length + 2);
      const ul = brand.querySelector('.lg-feats');
      if (ul) ul.innerHTML = [[I.people, 'People and system access'], [I.asset, 'Assets, licences and repairs'], [I.help, 'Helpdesk and service requests'], [I.check, 'Requests and approvals']].map(([i, t]) => `<li>${i}<span>${t}</span></li>`).join('');
    }
    const form = el.querySelector('.login-form'), pw = el.querySelector('#liPass'), user = el.querySelector('#liUser');
    if (form && pw && !form.dataset.sc) {
      form.dataset.sc = '1';
      // which screen opens after signing in (links from step 2)
      const t = safe(() => window.SPAR_LINKS && SPAR_LINKS.parse(location.hash), null);
      const mod = t && safe(() => MODULES.find(m => m.k === t.m), null);
      if (mod && t.m !== 'dashboard') {
        const what = mod.k === 'ws' && t.p.g ? t.p.g : mod.l;
        el.querySelector('#pwForm').insertAdjacentHTML('beforebegin', `<div class="alert info lg-next" role="status">After you sign in, SPAR Central opens <b>${esc(what)}</b>${t.p.id ? ' (the record in your link)' : ''}.</div>`);
      }
      // show password + Caps Lock
      const wrap = document.createElement('div'); wrap.className = 'lg-pw'; pw.parentNode.insertBefore(wrap, pw); wrap.appendChild(pw);
      wrap.insertAdjacentHTML('beforeend', `<button type="button" class="lg-eyebtn" aria-label="Show password" aria-pressed="false" title="Show password">${I.eye}</button>`);
      wrap.insertAdjacentHTML('afterend', '<div class="lg-caps small" role="status" aria-live="polite"></div>');
      const btn = wrap.querySelector('.lg-eyebtn'), caps = form.querySelector('.lg-caps');
      btn.onclick = () => { const show = pw.type === 'password'; pw.type = show ? 'text' : 'password'; btn.innerHTML = show ? I.eyeOff : I.eye; btn.setAttribute('aria-pressed', String(show)); btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); btn.title = btn.getAttribute('aria-label'); pw.focus(); };
      const capsCheck = e => { if (e.getModifierState) caps.textContent = e.getModifierState('CapsLock') ? 'Caps Lock is on.' : ''; };
      pw.addEventListener('keydown', capsCheck); pw.addEventListener('keyup', capsCheck);
      pw.addEventListener('blur', () => { caps.textContent = ''; });
      el.querySelector('#pwForm').addEventListener('submit', () => { if (pw.type === 'text') btn.click(); }, true);   // never leave the password visible
      // footer: version and site
      const foot = document.createElement('p'); foot.className = 'lg-ver small muted'; form.appendChild(foot);
      const show = s => { foot.textContent = `SPAR Central ${s.version ? 'version ' + String(s.version).split('+')[0] : ''}${s.site ? ' · ' + (String(s.site).toUpperCase() === 'TEST' ? 'test site – practice data' : 'live site') : ''}`; };
      if (STATUS) show(STATUS); else fetch('api/status', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(s => { if (s) { STATUS = s; show(s); } }).catch(() => {});
      if (user && !user.value) setTimeout(() => { if (document.activeElement === document.body || !document.activeElement) user.focus(); }, 60);
    }
  }
  const baseLogin = renderLogin;
  renderLogin = function () { const r = baseLogin.apply(this, arguments); safe(dress); return r; };
  safe(dress);

  const css = document.createElement('style');
  css.textContent = `.login-brand .lg-sub{font-size:15px;font-weight:600;color:var(--green,#3fbf7a);margin:6px 0 10px;max-width:42ch}
  .login-brand .logo-plate img{image-rendering:auto}
  .lg-pw{position:relative}.lg-pw .inp{padding-right:44px;width:100%}
  .lg-eyebtn{all:unset;position:absolute;right:6px;top:50%;transform:translateY(-50%);width:32px;height:32px;display:grid;place-items:center;border-radius:6px;cursor:pointer;color:var(--muted)}
  .lg-eyebtn:hover,.lg-eyebtn:focus-visible{color:var(--ink);background:var(--hover,rgba(127,127,127,.15))}
  .lg-eyebtn:focus-visible{outline:2px solid var(--green);outline-offset:1px}
  .lg-caps{color:var(--amber,#f0b44c);min-height:18px;margin-top:4px}
  .lg-next{margin:0 0 12px}
  .lg-ver{margin-top:16px}
  @media (max-width:760px){body:has(#login:not(.hidden)) #testSiteBar{bottom:calc(8px + env(safe-area-inset-bottom,0px))!important}}`;
  document.head.appendChild(css);
})();
