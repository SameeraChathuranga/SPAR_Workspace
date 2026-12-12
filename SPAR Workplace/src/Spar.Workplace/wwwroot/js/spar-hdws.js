/* SPAR Workplace – the Helpdesk follows the IT / Maintenance switch everywhere (2026-12-06). Loaded after spar-signin.js.
   The ticket lists, queues and dashboards were already filtered by the selected division (spar-hddiv.js); now the words and
   the screens offered follow it too:
     • “IT Work Queue” is called “Maintenance Work Queue” when Maintenance is selected (“Work Queue” for both together) –
       in the menu, the workspace, the page title and the breadcrumb. It is the same queue, filtered by division.
     • Screens that only exist for IT – Remote Diagnosis, Service Catalogue, Branches & Terminals – are not offered in the
       Helpdesk workspace while Maintenance is selected (they still open from a link for people allowed to use them).
     • Helpdesk Home: with Maintenance selected the emergency card shows the maintenance emergency number (gas, water, power,
       fire safety) instead of the IT hotline; an administrator sets the number on the card.
     • Help Centre: “the IT team” reads “the Maintenance team” when Maintenance is selected. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !window.SPAR_HDDIV) return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const div = () => safe(() => SPAR_HDDIV.viewDiv(), 'IT');
  const NAME = { IT: 'IT', FM: 'Maintenance', ALL: 'IT and Maintenance' };
  const IT_ONLY = new Set(['hd-remote', 'svc-catalogue', 'hd-branches']);
  const queueLabel = () => div() === 'FM' ? 'Maintenance Work Queue' : div() === 'IT' ? 'IT Work Queue' : 'Work Queue';

  function relabel() { const q = MODULES.find(m => m.k === 'hd-queue'); if (q) q.l = queueLabel(); }
  if (typeof renderNav === 'function') { const b = renderNav; renderNav = function () { safe(relabel); return b.apply(this, arguments); }; }
  if (typeof render === 'function') { const b = render; render = function () { safe(relabel); return b.apply(this, arguments); }; }
  relabel();

  const edit = (html, fn) => safe(() => { const t = document.createElement('template'); t.innerHTML = html; fn(t.content); return t.innerHTML; }, html);
  const keyOf = el => ((el.getAttribute('onclick') || '').match(/go\('([^']+)'/) || [])[1];

  /* Helpdesk workspace: division words, IT-only screens hidden for Maintenance */
  if (typeof VIEWS.ws === 'function') {
    const baseWs = VIEWS.ws;
    VIEWS.ws = function () {
      const html = baseWs.apply(this, arguments);
      if (!ROUTE.p || ROUTE.p.g !== 'Helpdesk') return html;
      const d = div();
      return edit(html, f => {
        f.querySelectorAll('[onclick]').forEach(el => {
          const k = keyOf(el);
          if (d === 'FM' && IT_ONLY.has(k)) { el.remove(); return; }
          if (k === 'hd-queue') el.querySelectorAll('*').forEach(n => { if (n.children.length) return;
            if (/^IT work queue$/.test(n.textContent.trim())) n.textContent = queueLabel().replace(/ Work Queue$/, ' work queue');   // sentence-case labels; tiles keep the screen name
            if (/^Tickets for IT to work on$/i.test(n.textContent.trim())) n.textContent = `Tickets for ${NAME[d]} to work on`; });
        });
        // the workspace description follows the division
        const desc = { IT: 'IT tickets – POS, computers, network and systems – with remote diagnosis, guides and branches.', FM: 'Store maintenance tickets – building, refrigeration, electrical, plumbing and equipment.' }[d];
        const p = desc && [...f.querySelectorAll('.ws-t p, .ws-t div')].find(x => /IT and store maintenance tickets/i.test(x.textContent) && !x.children.length);
        if (p) p.textContent = desc;
        // a quick button whose label is plain text next to its icon
        f.querySelectorAll('.ws-q').forEach(b => { if (keyOf(b) === 'hd-queue') { const tn = [...b.childNodes].find(n => n.nodeType === 3 && /work queue/i.test(n.textContent)); if (tn) tn.textContent = ' ' + queueLabel().replace(/ Work Queue$/, ' work queue'); } });
      });
    };
  }

  /* ------------------------------------------------------------------ assigning technicians from the queue
     Technicians are the members of a support group (technician assignments – Administration › User permissions › support
     groups, or Configuration › Technician assignments); a ticket offers the members of its division only (spar-hddiv.js). */
  const canAssign = () => safe(() => hasPermission('HELPDESK_ASSIGN'), false);
  const divTechs = d => safe(() => [...new Set(list2('technicianAssignments').filter(x => x.status === 'ACTIVE' && (!d || safe(() => Q.get('supportGroups', x.supportGroupId).division, '') === d)).map(x => x.userId))]
    .filter(u => safe(() => byId('users', u).status === 'ACTIVE', false)), []);
  const list2 = k => (typeof DB !== 'undefined' && DB && DB[k]) || [];
  const assignTr = t => safe(() => findTransitions(t, Q.id('ticketStatuses', 'ASSIGNED'), true)[0], null);
  window.hdQueueAssign = function (id) {
    const t = Q.get('helpdeskTickets', id); if (!t) return;
    const tr = assignTr(t); if (!tr) return toast('This ticket cannot be assigned in its current status – open it to see the next steps.', 'warn');
    // the window offers the technicians of the ticket's own division (spar-hddiv.js reads SPAR_HD_CTX)
    window.SPAR_HD_CTX = id;
    try { uiTransition(id, tr.id); } finally { window.SPAR_HD_CTX = null; }
  };
  if (typeof VIEWS['hd-queue'] === 'function') {
    const baseQ = VIEWS['hd-queue'];
    VIEWS['hd-queue'] = function () {
      let html = baseQ.apply(this, arguments);
      html = html.replace('<h1>IT work queue</h1>', `<h1>${esc(queueLabel().replace(/ Work Queue$/, ' work queue'))}</h1>`);
      const d = div();
      if (d !== 'ALL' && canAssign() && !divTechs(d).length) {
        const admin = safe(() => hasPermission('USER_ACCOUNTS_MANAGE') || hasPermission('HELPDESK_MANAGE_CATALOGUE'), false);
        html = html.replace('<div class="tabs" role="tablist">', `<div class="alert warn">No ${esc(NAME[d])} technicians are set up yet, so tickets cannot be assigned to a person. ${admin ? `Add them to a ${esc(NAME[d])} support group in <a href="javascript:void 0" onclick="go('userperms')">User permissions</a> (support groups) or Configuration › Technician assignments.` : 'Ask an administrator to add the technicians to a support group.'}</div><div class="tabs" role="tablist">`);
      }
      if (!canAssign()) return html;
      // an “Assign technician” button under each open card that can be assigned
      return edit(html, f => f.querySelectorAll('button.card[onclick*="hd-ticket"]').forEach(card => {
        const id = ((card.getAttribute('onclick') || '').match(/id:'([^']+)'/) || [])[1], t = id && Q.get('helpdeskTickets', id);
        if (!t || !assignTr(t)) return;
        card.insertAdjacentHTML('afterend', `<button type="button" class="btn sm hq-assign" onclick="hdQueueAssign('${esc(id)}')">${t.technicianUserId ? 'Reassign' : 'Assign technician'}</button>`);
      }));
    };
  }
  /* the assign / escalate window explains an empty technician list */
  ['uiTransition', 'uiEscalate'].forEach(fn => {
    if (typeof window[fn] !== 'function') return;
    const base = window[fn];
    window[fn] = function () {
      const r = base.apply(this, arguments);
      setTimeout(() => safe(() => {
        const m = [...document.querySelectorAll('.modal')].pop(), s = m && m.querySelector('select[name="technicianUserId"]');
        if (!s || [...s.options].filter(o => o.value).length || m.querySelector('.hq-none')) return;
        const tid = arguments[0], t = Q.get('helpdeskTickets', tid), d = safe(() => SPAR_HDDIV.typeDiv(t.ticketTypeId), '') || div();
        s.insertAdjacentHTML('afterend', `<div class="small hq-none" style="color:var(--amber,#b26b00);margin-top:4px">Nobody can be chosen: no active ${esc(NAME[d] || '')} technician is in a support group yet. You can still assign the ticket to the group; add technicians in Administration › User permissions (support groups).</div>`);
      }), 30);
      return r;
    };
  });
  // plain function names are used in onclick attributes – keep them pointing at the wrapped versions
  safe(() => { uiTransition = window.uiTransition; uiEscalate = window.uiEscalate; });

  /* Helpdesk Home: the emergency card for Maintenance */
  const mHot = () => safe(() => DB.settings.maintenanceHotline, '') || '';
  window.hdMaintHotline = function () {
    if (!safe(() => hasPermission('CONFIG_EDIT_ALL'), false)) return;
    openModal('Maintenance emergency number', `<p class="small muted" style="margin-top:0">Shown to stores on Helpdesk Home when Maintenance is selected – for gas smell, flooding, power failure or fire-safety problems.</p>
      <label class="f" for="mhNum">Phone number</label><input class="inp" id="mhNum" value="${esc(mHot())}" maxlength="40" placeholder="e.g. 011 234 5678">`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: o => {
        const v = $('#mhNum', o).value.trim();
        if (v && !/^[\d+\s()\-]{6,40}$/.test(v)) throw new Error('Enter a phone number (digits, spaces, + and - only).');
        DB.settings.maintenanceHotline = v; closeModal(o.id); commit('Maintenance emergency number saved.'); render(); return false;
      } }]);
  };
  function maintCard() {
    const n = mHot(), admin = safe(() => hasPermission('CONFIG_EDIT_ALL'), false);
    if (!n && !admin) return null;
    const t = document.createElement('template');
    t.innerHTML = `<div class="hx-quick hx-in"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17v.01"/></svg><div><b>Maintenance emergency?</b><div class="small muted">Gas smell, flooding, power failure or a fire-safety problem: make the area safe and call the maintenance emergency number. Then record it here as a ticket.</div></div><span class="go">${n ? `<a class="btn pri" href="tel:${esc(n.replace(/[^\d+]/g, ''))}">Call ${esc(n)}</a>` : ''}${admin ? ` <button class="btn sm" onclick="hdMaintHotline()">${n ? 'Change number' : 'Set emergency number'}</button>` : ''}</span></div>`;
    return t.content.firstElementChild;
  }
  if (typeof VIEWS['hd-home'] === 'function') {
    const baseH = VIEWS['hd-home'];
    VIEWS['hd-home'] = function () {
      const html = baseH.apply(this, arguments);
      if (div() !== 'FM') return html;
      return edit(html, f => {
        const card = [...f.querySelectorAll('.hx-quick')].find(c => /POS or till completely down/i.test(c.textContent));
        if (card) { const m = maintCard(); if (m) card.replaceWith(m); else card.remove(); }
      });
    };
  }

  /* Help Centre wording */
  if (typeof VIEWS['hd-help'] === 'function') {
    const baseHelp = VIEWS['hd-help'];
    VIEWS['hd-help'] = function () {
      const html = baseHelp.apply(this, arguments);
      if (div() !== 'FM') return html;
      return edit(html, f => {
        const walk = document.createTreeWalker(f, NodeFilter.SHOW_TEXT); let n;
        while ((n = walk.nextNode())) n.nodeValue = n.nodeValue.replace(/\bfrom the IT team\b/g, 'from the Maintenance team').replace(/\bIT will help\b/g, 'Maintenance will help');
        // the IT hotline button does not belong on the Maintenance side
        f.querySelectorAll('a[href^="tel:"]').forEach(a => { const n2 = mHot(); if (n2) { a.href = 'tel:' + n2.replace(/[^\d+]/g, ''); a.textContent = 'Call ' + n2; } else a.remove(); });
      });
    };
  }

  const css = document.createElement('style');
  css.textContent = `.hq-assign{display:block;width:100%;margin:-4px 0 10px}`;
  document.head.appendChild(css);

  window.SPAR_HDWS = { queueLabel, IT_ONLY, divTechs };
})();
