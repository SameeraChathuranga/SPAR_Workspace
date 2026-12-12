/* SPAR Workplace – Home dashboard, menu help card and sign-in card (3.15, 2026-12-08). Loaded after spar-polish.js.
   Only with the SPAR Workplace style. Everything shown comes from the records the person can already see – no sample
   figures. Presentation only: no record, route or permission changes.
   • Home: greeting banner with date and time and the person's figures (from spar-polish.js), then
       Quick actions (the screens the person can open) · My recent activity (own requests, tickets, tasks and approvals
       given) · Service request summary (helpdesk tickets the person can see, by state) · Upcoming tasks (own open tasks
       by due date, then approvals waiting) · Did you know (a tip of the day with a link).
     The existing Home blocks (critical alerts, expiring items, assets needing attention …) follow unchanged.
     The banner shows the "Sign-in picture" of Administration › Branding (e.g. a store photo) when one is uploaded,
     otherwise the SPAR mark.
   • Menu: a "Need help?" card (Report an issue; the emergency number if one is set) and the version at the bottom.
   • Sign-in: "Welcome back!" heading, field icons, the version under the brand side. */
(function () {
  'use strict';
  if (typeof document === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const on = () => document.documentElement.dataset.ui === 'workplace';
  const list = k => (typeof DB !== 'undefined' && DB && DB[k]) || [];
  const modOk = k => safe(() => { const m = MODULES.find(x => x.k === k); return !!m && canSeeModule(m); }, false);
  const IC = n => { const d = (window.SPAR_IC || (typeof IC_ !== 'undefined' ? IC_ : {}))[n] || ''; return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`; };
  let VERSION = '';
  fetch('help/release-notes.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => { if (j && j.current) { VERSION = j.current; safe(sideHelp); safe(loginBits); } }).catch(() => { /* version stays hidden */ });

  /* ------------------------------------------------------------------ helpers */
  const ago = ts => { const m = Math.round((Date.now() - new Date(ts)) / 6e4); if (!isFinite(m)) return ''; if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; const h = Math.round(m / 60); if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago'); const d = Math.round(h / 24); return d < 31 ? d + (d === 1 ? ' day ago' : ' days ago') : new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
  const PILL = { ok: ['Approved', 'ok'], done: ['Done', 'ok'], closed: ['Closed', 'ok'], resolved: ['Resolved', 'ok'], new: ['New', 'new'], pending: ['Pending', 'wait'], prog: ['In progress', 'new'], rej: ['Rejected', 'bad'], upd: ['Updated', 'ok'] };
  const catOf = t => safe(() => tstOf(t).statusCategory, '') || '';

  /* ------------------------------------------------------------------ my recent activity */
  function activity() {
    const me = safe(() => CU.id, ''), out = [];
    list('formSubmissions').forEach(s => {
      if (s.status === 'DRAFT') return;
      const name = esc((s.formNo || '') + ((s.data || {}).subject ? ' – ' + s.data.subject : s.title ? ' – ' + s.title : ''));
      if (s.requesterId === me) {
        const st = s.status === 'REJECTED' ? PILL.rej : s.status === 'PENDING' ? PILL.pending : s.status === 'CANCELLED' ? ['Withdrawn', 'bad'] : PILL.ok;
        out.push({ ts: s.completedAt || s.modifiedDate || s.submittedAt, ic: s.status === 'PENDING' ? 'clock' : s.status === 'REJECTED' ? 'x' : 'check', t: `Your request <b>${name}</b> ${s.status === 'PENDING' ? 'is waiting for approval' : s.status === 'REJECTED' ? 'was rejected' : s.status === 'CANCELLED' ? 'was withdrawn' : 'was approved'}.`, p: st, go: `formView('${s.id}')` });
      }
      (s.steps || []).forEach(x => { if (x.actedBy === me && x.actedDate) out.push({ ts: x.actedDate, ic: 'check', t: `You ${x.state === 'REJECTED' ? 'rejected' : x.type === 'TASK' ? 'completed' : 'approved'} <b>${name}</b> (${esc(x.name || '')}).`, p: x.state === 'REJECTED' ? PILL.rej : PILL.done, go: `formView('${s.id}')` }); });
    });
    safe(() => visibleTickets(), []).forEach(t => {
      if (t.reporterUserId !== me && t.createdBy !== me && t.technicianUserId !== me) return;
      const c = catOf(t), mine = t.technicianUserId === me && t.reporterUserId !== me;
      const p = c === 'CLOSED' ? PILL.closed : c === 'RESOLVED' ? PILL.resolved : c === 'NEW' ? PILL.new : PILL.prog;
      out.push({ ts: t.modifiedDate || t.createdDate, ic: 'inbox', t: `${mine ? 'Ticket assigned to you' : 'Your ticket'} <b>${esc(t.ticketNo + ' – ' + (t.title || ''))}</b>${c === 'NEW' ? ' was created' : ' was updated'}.`, p, go: `go('hd-ticket',{id:'${t.id}'})` });
    });
    list('tasks').forEach(k => { if (k.ownerUserId === me && k.modifiedDate) out.push({ ts: k.modifiedDate, ic: 'list', t: `Task <b>${esc((k.taskNo || '') + ' – ' + (k.title || ''))}</b> was updated.`, p: safe(() => taskOpen(k), true) ? PILL.prog : PILL.done, go: modOk('tasks') ? `go('tasks')` : '' }); });
    return out.filter(x => x.ts).sort((a, b) => String(b.ts).localeCompare(String(a.ts))).slice(0, 5);
  }

  /* ------------------------------------------------------------------ service request summary (donut) */
  function summary() {
    const t = safe(() => visibleTickets(), []); if (!t.length) return null;
    const g = { Closed: 0, 'In progress': 0, Open: 0 };
    t.forEach(x => { const c = catOf(x); if (c === 'CLOSED' || c === 'RESOLVED') g.Closed++; else if (c === 'NEW') g.Open++; else g['In progress']++; });
    return { total: t.length, rows: [['Closed', g.Closed, '#00A650'], ['In progress', g['In progress'], '#2E8BE6'], ['Open', g.Open, '#F29A1F']] };
  }
  function donut(s) {
    const R = 52, C = 2 * Math.PI * R; let off = 0;
    const segs = s.rows.filter(r => r[1]).map(r => { const len = r[1] / s.total * C, gap = s.rows.filter(x => x[1]).length > 1 ? 2.5 : 0; const el = `<circle cx="64" cy="64" r="${R}" fill="none" stroke="${r[2]}" stroke-width="16" stroke-dasharray="${Math.max(0, len - gap).toFixed(2)} ${(C - len + gap).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 64 64)"><title>${esc(r[0])}: ${r[1]}</title></circle>`; off += len; return el; }).join('');
    return `<svg viewBox="0 0 128 128" width="128" height="128" role="img" aria-label="Tickets by state"><circle cx="64" cy="64" r="${R}" fill="none" stroke="var(--nav-h)" stroke-width="16"/>${segs}<text x="64" y="62" text-anchor="middle" class="wp-d-n">${s.total}</text><text x="64" y="80" text-anchor="middle" class="wp-d-l">Total</text></svg>`;
  }

  /* ------------------------------------------------------------------ upcoming tasks */
  function upcoming() {
    const me = safe(() => CU.id, ''), out = [];
    list('tasks').filter(k => k.ownerUserId === me && safe(() => taskOpen(k), false)).forEach(k => out.push({ d: k.due || '', t: (k.taskNo ? k.taskNo + ' – ' : '') + (k.title || 'Task'), s: k.due ? 'Due ' + new Date(k.due).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'No due date', go: `go('tasks')` }));
    out.sort((a, b) => (a.d || '9999').localeCompare(b.d || '9999'));
    safe(() => SPAR_REQVIS.inboxRows(), []).forEach(r => out.push({ d: r.s.submittedAt || '', t: `${r.w && r.w.st && r.w.st.type === 'TASK' ? 'Complete' : 'Approve'} ${r.s.formNo || ''}${(r.s.data || {}).subject ? ' – ' + r.s.data.subject : ''}`, s: 'Waiting since ' + ago(r.w && r.w.start || r.s.submittedAt), go: `formView('${r.s.id}')` }));
    return out.slice(0, 3);
  }

  /* ------------------------------------------------------------------ did you know */
  const TIPS = [
    ['You can follow your tickets and see who is working on them on the My tickets page.', 'Go to My tickets', 'hd-my'],
    ['Press Ctrl + K anywhere to search people, assets, tickets, requests and documents at once.', 'Open search', ''],
    ['Click the star beside any page title to pin it to your menu – it follows you to every device.', 'See your Home', 'dashboard'],
    ['In any long list, click a column heading to sort it; click again to reverse.', 'Open the asset register', 'as-register'],
    ['Approvals waiting for you are also sent as notifications – open them straight from the bell.', 'Open approvals', 'approvals'],
    ['Collapse the menu to icons with the button at the left of the top bar for more room.', '', ''],
  ];
  const tip = () => { const ok = TIPS.filter(t => !t[2] || modOk(t[2])); return ok[Math.floor(Date.now() / 864e5) % ok.length]; };

  /* ------------------------------------------------------------------ Home */
  function home() {
    if (!on() || typeof ROUTE === 'undefined' || ROUTE.m !== 'dashboard') return;
    const c = document.getElementById('content'), hero = c && c.querySelector(':scope > .page-h.wp-hero');
    if (!hero || c.querySelector('.wp-dash')) return;
    hero.classList.add('wp-hero2');
    // date and time in the greeting line
    const meta = hero.querySelector('.wp-meta');
    if (meta && !meta.querySelector('.wp-time')) meta.insertAdjacentHTML('beforeend', `<span aria-hidden="true">·</span><span class="wp-time">${new Date().toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true })}</span>`);
    // the fourth figure as a chip, then the My work cards are not needed twice
    const chips = hero.querySelector('.wp-chips'), cards = [...c.querySelectorAll('.ux-cards > .card[onclick]')];
    if (chips && cards[3] && chips.children.length < 4) { const b = document.createElement('button'); b.type = 'button'; b.className = 'wp-chip'; b.setAttribute('onclick', cards[3].getAttribute('onclick')); b.innerHTML = `${IC('file')}<b>${esc(cards[3].querySelector('.n').textContent)}</b>${esc(cards[3].querySelector('.l').textContent.toLowerCase())}`; chips.appendChild(b); }
    if (chips) { const ux = c.querySelector('.ux-home .ux-cards'); if (ux) ux.classList.add('wp-dup'); }
    // picture on the right: the sign-in picture from Branding, otherwise the SPAR mark
    if (!hero.querySelector('.wp-art')) {
      const pic = safe(() => DB.settings.branding.picture, '');
      hero.insertAdjacentHTML('beforeend', pic ? `<div class="wp-art photo" aria-hidden="true"><img src="api/brand/img/picture" alt=""></div>` : `<div class="wp-art rings" aria-hidden="true"></div>`);
    }
    // the dashboard grid
    const qa = c.querySelector('.wp-todo'), qh = c.querySelector('.wp-todo-h');
    const act = activity(), sum = summary(), up = upcoming(), tp = tip();
    const box = document.createElement('div'); box.className = 'wp-dash';
    box.innerHTML = `
      <section class="panel wp-qa"><h3>${IC('trend')}<span>Quick actions</span></h3><div class="wp-qa-b"></div></section>
      <section class="panel wp-act-p"><h3>${IC('history')}<span>My recent activity</span></h3>
        ${act.length ? `<ul class="wp-feed">${act.map(a => `<li ${a.go ? `role="button" tabindex="0" onclick="${a.go}" onkeydown="if(event.key==='Enter')this.click()"` : ''}><span class="wp-fi ${a.p[1]}">${IC(a.ic)}</span><span class="wp-ft">${a.t}<small>${esc(ago(a.ts))}</small></span><span class="wp-pill2 ${a.p[1]}">${esc(a.p[0])}</span></li>`).join('')}</ul>`
          : '<div class="empty">Nothing yet – your requests, tickets and approvals will show here.</div>'}</section>
      ${sum ? `<section class="panel wp-sum"><h3>${IC('chart')}<span>Service request summary</span></h3>
        <div class="wp-sum-b" ${modOk('hd-queue') || modOk('hd-my') ? `role="button" tabindex="0" onclick="go('${modOk('hd-queue') ? 'hd-queue' : 'hd-my'}')"` : ''}>${donut(sum)}
        <ul>${sum.rows.map(r => `<li><i style="background:${r[2]}"></i><span>${esc(r[0])}</span><b>${r[1]}</b><small>${Math.round(r[1] / sum.total * 100)}%</small></li>`).join('')}</ul></div>
        <p class="small muted" style="margin:8px 0 0">Helpdesk tickets you can see.</p></section>` : ''}
      <section class="panel wp-up"><h3>${IC('calendar')}<span>Upcoming tasks</span>${modOk('tasks') ? `<button type="button" class="wp-more" onclick="go('tasks')">View all →</button>` : ''}</h3>
        ${up.length ? `<ul class="wp-tasks">${up.map(u => { const d = u.d ? new Date(u.d) : null; return `<li role="button" tabindex="0" onclick="${u.go}" onkeydown="if(event.key==='Enter')this.click()"><span class="wp-date">${d && !isNaN(d) ? `<small>${d.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase()}</small><b>${d.getDate()}</b>` : IC('clock')}</span><span class="wp-tt"><b>${esc(u.t)}</b><small>${IC('clock')}${esc(u.s)}</small></span></li>`; }).join('')}</ul>`
          : '<div class="empty">No open tasks or approvals – you are up to date.</div>'}</section>
      <section class="wp-tip"><h3>${IC('info')}<span>Did you know?</span></h3><p>${esc(tp[0])}</p>${tp[1] ? `<button type="button" class="wp-tip-b" onclick="${tp[2] ? `go('${tp[2]}')` : `document.getElementById('gsearch')&&document.getElementById('gsearch').focus()`}">${esc(tp[1])} →</button>` : ''}</section>`;
    hero.after(box);
    if (qa) { box.querySelector('.wp-qa-b').appendChild(qa); qa.classList.add('wp-tiles'); } else box.querySelector('.wp-qa').remove();
    if (qh) qh.remove();
  }

  /* ------------------------------------------------------------------ menu: help card and version */
  function sideHelp() {
    const sb = document.getElementById('sidebar'); if (!sb || !on() || typeof CU === 'undefined' || !CU) return;
    let h = sb.querySelector(':scope > .wp-help');
    const hot = safe(() => DB.settings.maintenanceHotline, '') || '';
    const html = `<div class="wp-help-c">${IC('info')}<div><b>Need help?</b>${modOk('hd-report') ? `<button type="button" onclick="go('hd-report')">Report an issue →</button>` : ''}${modOk('hd-help') ? `<button type="button" onclick="go('hd-help')">Help centre →</button>` : ''}${hot ? `<small>Maintenance emergencies: <a href="tel:${esc(hot.replace(/[^\d+]/g, ''))}">${esc(hot)}</a></small>` : ''}</div></div>${VERSION ? `<p class="wp-ver">SPAR Workplace v${esc(VERSION)}</p>` : ''}`;
    if (!h) { h = document.createElement('div'); h.className = 'wp-help'; sb.appendChild(h); }
    if (h.dataset.v !== html) { h.innerHTML = html; h.dataset.v = html; }
  }
  if (typeof renderNav === 'function') { const baseNav = renderNav; renderNav = function () { const r = baseNav.apply(this, arguments); safe(sideHelp); return r; }; }

  /* ------------------------------------------------------------------ sign-in card */
  function loginBits() {
    const el = document.getElementById('login'); if (!el || el.classList.contains('hidden') || !on() || !el.querySelector('#pwForm')) return;
    const brand = el.querySelector('.login-brand');
    if (brand && VERSION && !brand.querySelector('.wp-lg-ver')) { const org = brand.querySelector(':scope > p.small'); if (org) org.insertAdjacentHTML('beforeend', `<span class="wp-lg-ver"> &nbsp;|&nbsp; Workplace v${esc(VERSION)}</span>`); }
  }

  let q = false;
  const soon = () => { if (q) return; q = true; requestAnimationFrame(() => { q = false; safe(home); safe(loginBits); safe(sideHelp); }); };
  new MutationObserver(soon).observe(document.body, { childList: true, subtree: true });
  new MutationObserver(soon).observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui'] });
})();
