/* SPAR Workplace - helpdesk experience for stores (ideas taken from the vendor support portal, our own design):
     - Helpdesk Home: greeting, "Report a problem", cards for open tickets / waiting on you / next on-site visit /
       support plan, your open tickets, "POS completely down? call the IT hotline", popular help articles
     - Report an issue in 4 steps (Where -> What -> Describe -> How bad) with a live "Your ticket" summary that
       shows the priority and the promised first-response and fix times from the SLA policy
     - Branches & terminals: every store with its devices (POS terminals, printers, scales ...), terminal no.,
       remote-access ID, open tickets per device
     - Help centre: search, popular searches, topic cards with article counts, popular articles, "still stuck"
     - On-site visits: book an IT visit on a ticket (date, time window, technician); shown on the ticket and at home
     - soft entrance animations, hover lift, animated stepper (switched off for "reduce motion")
   The existing ticket form, its checks and submitIssue() are unchanged: the 4 steps re-arrange the same fields.
   Server: AccessRules (siteVisits), ScopeFilter (store scope). Loaded after spar-posusers.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !VIEWS['hd-report']) return;
  const X = window.SPARX || {};
  const safe = (fn, d) => { try { return fn(); } catch (e) { console.error('[spar-hdx]', e); return d; } };
  const list = k => (DB && Array.isArray(DB[k])) ? DB[k] : (DB[k] = []);

  /* ================================================================ look and motion */
  const CSS = `
  .hx-hero{position:relative;overflow:hidden;display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:20px 22px;border-radius:16px;margin-bottom:14px;
    background:linear-gradient(120deg,color-mix(in srgb,var(--green) 22%,var(--panel)) 0%,var(--panel) 70%);border:1px solid var(--line)}
  .hx-hero h1{margin:2px 0 0;font-size:24px}.hx-hero .d{color:var(--muted);font-size:13px}
  .hx-hero .ic{width:46px;height:46px;border-radius:12px;display:grid;place-items:center;background:color-mix(in srgb,var(--green) 18%,transparent);color:var(--green);flex:none}
  .hx-hero .go{margin-left:auto}.hx-hero .art{position:absolute;right:-10px;bottom:-14px;width:260px;opacity:.16;pointer-events:none;color:var(--green)}
  .hx-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px;margin-bottom:14px}
  .hx-card{position:relative;padding:16px;border-radius:14px;background:var(--panel);border:1px solid var(--line);cursor:pointer;transition:transform .18s ease,box-shadow .18s ease,border-color .18s ease}
  .hx-card:hover{transform:translateY(-3px);box-shadow:0 10px 26px rgba(0,0,0,.12);border-color:color-mix(in srgb,var(--green) 45%,var(--line))}
  .hx-card .t{font-size:13px;color:var(--muted)}.hx-card .n{font-size:28px;font-weight:700;margin:6px 0 2px}.hx-card .s{font-size:12.5px;color:var(--muted)}
  .hx-card .ic{position:absolute;right:14px;top:14px;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:color-mix(in srgb,var(--green) 14%,transparent);color:var(--green)}
  .hx-card.warn{border-color:color-mix(in srgb,var(--amber) 70%,var(--line))}.hx-card.warn .t{color:var(--amber);font-weight:600}.hx-card.warn .ic{background:color-mix(in srgb,var(--amber) 16%,transparent);color:var(--amber)}
  .hx-card.warn.live .ic{animation:hxPulse 1.8s ease-in-out infinite}
  .hx-in{animation:hxUp .42s cubic-bezier(.2,.7,.2,1) both}.hx-in:nth-child(2){animation-delay:.06s}.hx-in:nth-child(3){animation-delay:.12s}.hx-in:nth-child(4){animation-delay:.18s}.hx-in:nth-child(5){animation-delay:.24s}.hx-in:nth-child(6){animation-delay:.3s}
  @keyframes hxUp{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
  @keyframes hxPulse{0%,100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--amber) 45%,transparent)}50%{box-shadow:0 0 0 8px transparent}}
  .hx-quick{display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:16px 18px;border-radius:14px;border:1px solid color-mix(in srgb,var(--red) 40%,var(--line));background:color-mix(in srgb,var(--red) 7%,var(--panel));margin-bottom:14px}
  .hx-quick b{font-size:15px}.hx-quick .go{margin-left:auto}
  .hx-steps{display:flex;gap:8px;margin:0 0 16px}.hx-steps .st{flex:1;min-width:0}
  .hx-steps .bar{height:4px;border-radius:3px;background:var(--line);overflow:hidden}.hx-steps .bar i{display:block;height:100%;width:0;background:var(--green);transition:width .35s ease}
  .hx-steps .st.done .bar i,.hx-steps .st.on .bar i{width:100%}.hx-steps .lb{font-size:12.5px;margin-top:6px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .hx-steps .st.on .lb{color:var(--ink);font-weight:600}.hx-steps .st.done .lb{color:var(--green)}
  .hx-wiz{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:14px;align-items:start}@media(max-width:900px){.hx-wiz{grid-template-columns:1fr}}
  .hx-step{display:none}.hx-step.on{display:grid;animation:hxSlide .32s ease both}@keyframes hxSlide{from{opacity:0;transform:translateX(16px)}to{opacity:1;transform:none}}
  .hx-step h3{grid-column:1/-1;margin:0 0 4px;font-size:17px}
  .hx-sum{position:sticky;top:12px;padding:16px;border-radius:14px;background:var(--panel);border:1px solid var(--line)}
  .hx-sum h3{margin:0 0 10px;font-size:15px}.hx-sum dl{display:grid;grid-template-columns:86px 1fr;gap:6px 8px;margin:0;font-size:13px}.hx-sum dt{color:var(--muted)}.hx-sum dd{margin:0;font-weight:600;word-break:break-word}
  .hx-sum .pr{margin-top:12px;padding:10px;border-radius:10px;background:var(--row);font-size:12.5px}.hx-sum .pr b{font-size:14px}
  .hx-nav{display:flex;gap:8px;justify-content:space-between;margin-top:16px;padding-top:14px;border-top:1px solid var(--line)}
  .hx-search{position:relative;max-width:620px;margin:10px auto 0}.hx-search input{width:100%;height:50px;border-radius:14px;padding:0 16px 0 46px;font-size:16px}
  .hx-search svg{position:absolute;left:15px;top:15px;width:20px;height:20px;color:var(--muted)}
  .hx-chips{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:10px}.hx-chips button{border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:5px 12px;cursor:pointer;color:var(--ink);font:inherit;font-size:13px;transition:border-color .15s}
  .hx-chips button:hover{border-color:var(--green)}
  .hx-topics{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}.hx-topic{padding:16px;border-radius:14px;border:1px solid var(--line);background:var(--panel);cursor:pointer;transition:transform .18s,border-color .18s}
  .hx-topic:hover{transform:translateY(-3px);border-color:var(--green)}.hx-topic b{display:block;margin-bottom:2px}.hx-topic .s{font-size:12.5px;color:var(--muted)}.hx-topic .c{font-size:12px;color:var(--green);margin-top:8px}
  .hx-eyebrow{font-size:11.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--green);font-weight:700;margin:22px 0 4px}
  .hx-dev{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}.hx-devc{padding:12px;border-radius:12px;border:1px solid var(--line);background:var(--row);cursor:pointer;transition:border-color .15s}
  .hx-devc:hover{border-color:var(--green)}.hx-devc .m{font-family:Consolas,monospace;font-size:12px;color:var(--muted)}
  @media (prefers-reduced-motion: reduce){.hx-in,.hx-step.on,.hx-card.warn.live .ic{animation:none}.hx-card,.hx-topic{transition:none}.hx-card:hover,.hx-topic:hover{transform:none}}`;
  safe(() => { const s = document.createElement('style'); s.id = 'hx-css'; s.textContent = CSS; document.head.appendChild(s); });
  const I = {
    grid: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    ticket: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/></svg>',
    chat: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/></svg>',
    pin: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 21s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/></svg>',
    shield: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>',
    phone: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  };
  // own line-art of a store counter with a POS terminal (background decoration)
  const ART = '<svg class="art" viewBox="0 0 260 150" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10 140h240M30 140V96h200v44"/><rect x="58" y="52" width="70" height="44" rx="4"/><path d="M72 66h42M72 78h26"/><rect x="150" y="70" width="44" height="26" rx="3"/><path d="M158 80h28M158 88h18M172 52v18"/><circle cx="214" cy="40" r="16"/><path d="M206 40l6 6 10-12"/><path d="M40 36h40M40 24h24"/></svg>';

  /* ================================================================ shared helpers */
  const myStores = () => safe(() => [...new Set(storeReportLocations(CU.id).concat(typeof selfReportLocation === 'function' && hasPermission('HELPDESK_REPORT_SELF') ? [selfReportLocation(CU.id)] : []))].filter(Boolean), []);
  const tst = t => safe(() => tstOf(t), {}) || {};
  const isOpen = t => !!tst(t).isOpen;
  const mine = () => safe(() => visibleTickets(), []).filter(t => t.reporterUserId === CU.id || t.technicianUserId === CU.id || myStores().includes(t.locationId));
  const waitingOnMe = () => mine().filter(t => isOpen(t) && tst(t).reporterCanUpdate && (t.reporterUserId === CU.id || myStores().includes(t.locationId)));
  const hotline = () => (DB.settings && DB.settings.helpdeskHotline) || '';
  const visits = () => list('siteVisits');
  const upcomingVisits = locs => visits().filter(v => v.status === 'BOOKED' && v.date >= today() && (!locs || locs.includes(v.locationId))).sort((a, b) => (a.date + a.window).localeCompare(b.date + b.window));
  const fmtMins = m => !m ? '—' : m < 60 ? m + ' min' : m % 1440 === 0 ? (m / 1440) + ' day' + (m > 1440 ? 's' : '') : m % 60 === 0 ? (m / 60) + ' hour' + (m > 60 ? 's' : '') : Math.round(m / 60 * 10) / 10 + ' hours';
  const kbPub = () => Q.list('knowledgeArticles').filter(a => safe(() => kbCode(a), '') === 'PUBLISHED');
  const firstName = () => String((CU && CU.name) || '').split(/\s+/)[0];
  const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
  const longDate = () => new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const canBook = () => hasPermission('HELPDESK_DIAGNOSE') || hasPermission('HELPDESK_RESOLVE');

  /* ================================================================ Helpdesk Home */
  const HD_P = ['HELPDESK_REPORT_STORE', 'HELPDESK_REPORT_SELF', 'HELPDESK_VIEW_OWN', 'HELPDESK_VIEW_LOCATION', 'HELPDESK_VIEW_REGION', 'HELPDESK_VIEW_ALL'];
  MODULES.push({ k: 'hd-home', l: 'Helpdesk Home', i: 'home', p: HD_P, g: 'Helpdesk' },
    { k: 'hd-help', l: 'Help Centre', i: 'help', p: HD_P, g: 'Helpdesk' },
    { k: 'hd-branches', l: 'Branches & Terminals', i: 'location', p: HD_P.concat(['ASSET_REGISTER_VIEW']), g: 'Helpdesk' });
  if (typeof sortModules === 'function') sortModules();
  safe(() => { const i = MODULES.findIndex(m => m.k === 'hd-home'), first = MODULES.findIndex(m => m.g === 'Helpdesk'); if (i > first && first >= 0) MODULES.splice(first, 0, MODULES.splice(i, 1)[0]); });
  VIEWS['hd-home'] = function () {
    const my = mine(), open = my.filter(isOpen), wait = waitingOnMe(), stores = myStores();
    const nv = upcomingVisits(stores.length ? stores : null).filter(v => stores.length || my.some(t => t.id === v.ticketId))[0];
    const plans = Q.list('serviceContracts').filter(c => c.status === 'ACTIVE' && (!c.end || c.end >= today()) && (!(c.locationIds || []).length || (c.locationIds || []).some(l => stores.includes(l))));
    const sla = safe(() => selectSlaPolicy({ ticketTypeId: Q.id('ticketTypes', 'INC'), priorityId: '', locationId: stores[0] || '', applicationId: '' }), null);
    const pop = kbPub().sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0)).slice(0, 3);
    const canReport = hasPermission('HELPDESK_REPORT_STORE') || hasPermission('HELPDESK_REPORT_SELF');
    const card = (cls, t, n, s, ic, click) => `<div class="hx-card hx-in ${cls}" role="button" tabindex="0" onclick="${click}" onkeydown="if(event.key==='Enter')${click}"><div class="ic">${ic}</div><div class="t">${t}</div><div class="n">${n}</div><div class="s">${s}</div></div>`;
    return `<div class="hx-hero hx-in">${ART}<div class="ic">${I.grid}</div><div><div class="d">${esc(longDate())}</div><h1>${esc(greet())}, ${esc(firstName())}</h1>${stores.length ? `<div class="d">${esc(stores.map(l => nm('locations', l)).join(', '))}</div>` : ''}</div>${canReport ? `<button class="btn pri go" onclick="go('hd-report')">${ic('plus')}Report a problem</button>` : ''}</div>
      <div class="hx-cards">${card('', 'Open tickets', open.length, open.length ? 'Being worked on' : 'Nothing open. Good news.', I.ticket, "go('hd-my')")}
        ${card(wait.length ? 'warn live' : 'warn', 'Waiting on you', wait.length, wait.length ? 'IT needs your reply' : 'Nothing needs your reply', I.chat, 'hxWaiting()')}
        ${card('', 'Next on-site visit', nv ? esc(fd(nv.date)) : '—', nv ? esc(nv.window + ' · ' + (nv.technicianName || userName(nv.technicianUserId))) : 'None booked', I.pin, nv ? `go('hd-ticket',{id:'${nv.ticketId}'})` : '')}
        ${card('', 'Support plan', `<span style="font-size:18px">${esc(plans[0] ? plans[0].name : 'IT Helpdesk')}</span>`, sla ? 'First reply within ' + fmtMins(sla.firstResponseMins) : (plans.length > 1 ? '+' + (plans.length - 1) + ' more contracts' : 'Standard service'), I.shield, plans[0] && MODULES.some(m => m.k === 'amc' && canSeeModule(m)) ? "go('amc')" : '')}</div>
      ${hotline() || hasPermission('CONFIG_EDIT_ALL') ? `<div class="hx-quick hx-in">${I.phone}<div><b>POS or till completely down?</b><div class="small muted">Call the IT hotline so we can start straight away. It still creates a ticket you can track here.</div></div><span class="go">${hotline() ? `<a class="btn pri" href="tel:${esc(hotline().replace(/[^\d+]/g, ''))}">Call ${esc(hotline())}</a>` : ''}${hasPermission('CONFIG_EDIT_ALL') ? ` <button class="btn sm" onclick="hxHotline()">${hotline() ? 'Change number' : 'Set hotline number'}</button>` : ''}</span></div>` : ''}
      <div class="grid2"><div class="panel hx-in"><div class="panel-h"><span>Your open tickets</span><button class="btn sm link" onclick="go('hd-my')">See all</button></div>${open.length ? table([{ h: 'Ticket', f: t => `<b class="mono">${esc(t.ticketNo)}</b>` }, { h: 'Problem', f: t => esc(t.title) + `<div class="small muted">${esc(nm('locations', t.locationId))}</div>` }, { h: 'Status', f: t => esc(tst(t).name || '') + (tst(t).reporterCanUpdate ? ' ' + badge('your reply', 'amber') : '') }, { h: 'Updated', f: t => fdt(t.modifiedDate || t.createdDate) }], open.slice().sort((a, b) => String(b.modifiedDate || '').localeCompare(a.modifiedDate || '')).slice(0, 6), { onRow: t => `go('hd-ticket',{id:'${t.id}'})`, noTools: 1 }) : '<div class="pb small muted">You have no open tickets.</div>'}</div>
        <div class="panel hx-in"><div class="panel-h"><span>Quick fixes</span><button class="btn sm link" onclick="go('hd-help')">Help centre</button></div><div class="pb">${pop.length ? pop.map(a => `<div style="padding:8px 0;border-bottom:1px solid var(--line);cursor:pointer" onclick="uiKbView('${a.id}')"><b>${esc(a.title)}</b><div class="small muted">${esc(String(a.symptoms || '').slice(0, 110))}</div></div>`).join('') : '<span class="small muted">No help articles published yet.</span>'}</div></div></div>`;
  };
  window.hxWaiting = function () {
    const w = waitingOnMe(); if (!w.length) return toast('Nothing is waiting for your reply.');
    openModal('Waiting on you', `<p class="small muted" style="margin-top:0">IT has asked for information or a check on these tickets. The SLA clock is paused until you reply.</p>${table([{ h: 'Ticket', f: t => `<b class="mono">${esc(t.ticketNo)}</b>` }, { h: 'Problem', f: t => esc(t.title) }, { h: 'Status', f: t => esc(tst(t).name || '') }, { h: 'Since', f: t => fdt(t.statusChangedAt || t.modifiedDate) }], w, { onRow: t => `document.querySelectorAll('.overlay').forEach(o=>closeModal(o.id));go('hd-ticket',{id:'${t.id}'})`, noTools: 1 })}`, [{ label: 'Close' }], 'wide');
  };
  window.hxHotline = function () {
    formModal({ title: 'IT hotline number', fields: [T('helpdeskHotline', 'Phone number shown to stores', { val: hotline(), help: 'Shown on Helpdesk Home and in the Help centre.' })], action: 'hx.hotline', build: v => v, msg: 'Saved.' });
  };
  defAction('hx.hotline', () => ['PUT', '/api/v1/settings/helpdesk-hotline'], p => { AZ.require('CONFIG_EDIT_ALL'); DB.settings.helpdeskHotline = String(p.helpdeskHotline || '').trim(); AuditService.log('CONFIG_UPDATED', 'Settings', 'helpdeskHotline', DB.settings.helpdeskHotline); return DB.settings; }, false);

  /* ================================================================ Report an issue: 4 steps */
  const STEPS = [['Where', 'Where is the problem?'], ['What', 'What is not working?'], ['Describe', 'Tell us what is happening'], ['How bad', 'How bad is it?']];
  const STEP_OF = { rpType: 1, rpLoc: 1, rpCat: 2, rpSub: 2, rpNF: 2, rpNFd: 2, rpApp: 2, rpNet: 2, rpDev: 2, rpIsp: 2, rpTitle: 3, rpDesc: 3, rpTry: 3, rpBiz: 3, rpPhone: 3, rpPref: 3, rpParent: 3, rpStart: 3, rpEv_c: 3, rpEv_f: 3, rpImp: 4, rpUrg: 4, rpUsers: 4, rpDown: 4 };
  function stepOfChild(el) {
    if (el.querySelector('input[name="rpAsset"]') || el.querySelector('#rpNF')) return 2;
    if (el.querySelector('input[name="rpAcc"]')) return 2;
    for (const [id, s] of Object.entries(STEP_OF)) if (el.querySelector('#' + id)) return s;
    if (/Calculated priority/.test(el.textContent)) return 4;
    return 3;
  }
  function summary(root) {
    const v = id => { const e = root.querySelector('#' + id); return e ? e.value : ''; };
    const loc = v('rpLoc') && !root.querySelector('#rpLoc').disabled ? v('rpLoc') : HDF.locationId;
    const r = root.querySelector('input[name=rpAsset]:checked'), a = r && Q.get('items', r.value);
    const dev = a ? `${a.tag}${a.terminalNo ? ' · till ' + a.terminalNo : ''}` : root.querySelector('#rpNF') && root.querySelector('#rpNF').checked ? (v('rpNFd') || 'Not in register') : '—';
    const cat = Q.nm('ticketCategories', v('rpCat') || HDF.categoryId), sub = v('rpSub') ? Q.nm('ticketSubcategories', v('rpSub')) : '';
    const imp = v('rpImp') || HDF.impactId, urg = v('rpUrg') || HDF.urgencyId, pri = imp && urg ? calcPriority(imp, urg) : '';
    const sla = pri ? safe(() => selectSlaPolicy({ ticketTypeId: v('rpType') || HDF.ticketTypeId, priorityId: pri, locationId: loc, applicationId: v('rpApp'), categoryId: v('rpCat') }), null) : null;
    return `<h3>Your ticket</h3><dl><dt>Store</dt><dd>${esc(nm('locations', loc) || '—')}</dd><dt>Device</dt><dd>${esc(dev)}</dd><dt>Problem</dt><dd>${esc([cat, sub].filter(x => x && x !== '—').join(' › ') || '—')}${v('rpTitle') ? `<div class="small" style="font-weight:400">${esc(v('rpTitle'))}</div>` : ''}</dd></dl>
      <div class="pr">${pri ? `Priority ${priBadge(pri)}${sla ? `<div style="margin-top:6px">First reply within <b>${fmtMins(sla.firstResponseMins)}</b> · fix target <b>${fmtMins(sla.resolutionMins)}</b>${sla.calendarId ? ` <span class="muted">(${esc(nm('businessCalendars', sla.calendarId))})</span>` : ''}</div>` : ''}` : 'Priority is worked out from your answers in step 4.'}<div class="small muted" style="margin-top:6px">IT may adjust the priority after review.</div></div>`;
  }
  function wizard(root) {
    if (!root || root.querySelector('.hx-wiz')) return;
    const panel = root.querySelector('.panel .pb'), grid = panel && panel.querySelector(':scope > .fgrid'); if (!grid || grid.querySelector('.alert.warn button')) return;
    HDF.step = HDF.step || 1;
    const steps = STEPS.map((s, i) => { const d = document.createElement('div'); d.className = 'fgrid hx-step'; d.dataset.step = i + 1; d.innerHTML = `<h3>${esc(s[1])}</h3>`; return d; });
    // the reporter type tabs and the info note belong to step 1
    [...panel.children].filter(el => el !== grid && !el.classList.contains('actions')).forEach(el => { const w = document.createElement('div'); w.className = 'full'; w.appendChild(el); steps[0].appendChild(w); });
    [...grid.children].forEach(el => steps[stepOfChild(el) - 1].appendChild(el));
    const wrap = document.createElement('div'); wrap.className = 'hx-wiz';
    const left = document.createElement('div'), sum = document.createElement('div'); sum.className = 'hx-sum hx-in';
    left.innerHTML = `<div class="hx-steps">${STEPS.map((s, i) => `<div class="st" data-s="${i + 1}"><div class="bar"><i></i></div><div class="lb">${i + 1} ${esc(s[0])}</div></div>`).join('')}</div>`;
    steps.forEach(s => left.appendChild(s));
    const actions = panel.querySelector(':scope > .actions');
    const nav = document.createElement('div'); nav.className = 'hx-nav';
    nav.innerHTML = `<button class="btn" type="button" data-hx="back">Back</button><span style="display:flex;gap:8px"><button class="btn" type="button" data-hx="clear">Clear form</button><button class="btn pri" type="button" data-hx="next">Continue</button></span>`;
    left.appendChild(nav);
    // the form's own Submit button moves into the step bar; its duplicate "Clear form" is dropped
    const submitBtn = panel.querySelector('#rpSubmit');
    if (submitBtn) nav.querySelector('span').appendChild(submitBtn);
    if (actions) actions.remove();
    grid.replaceWith(wrap); wrap.appendChild(left); wrap.appendChild(sum);
    const show = () => {
      const n = HDF.step; steps.forEach(s => s.classList.toggle('on', +s.dataset.step === n));
      left.querySelectorAll('.hx-steps .st').forEach(st => { const k = +st.dataset.s; st.classList.toggle('on', k === n); st.classList.toggle('done', k < n); });
      nav.querySelector('[data-hx="back"]').style.visibility = n > 1 ? '' : 'hidden';
      nav.querySelector('[data-hx="next"]').style.display = n < 4 ? '' : 'none';
      if (submitBtn) submitBtn.style.display = n === 4 ? '' : 'none';
      sum.innerHTML = summary(root);
    };
    const need = n => {
      const v = id => { const e = root.querySelector('#' + id); return e ? String(e.value || '').trim() : 'x'; };
      if (n === 2) {
        if (!v('rpCat')) return 'Choose what is not working.';
        if (root.querySelector('#rpNF')) { if (root.querySelector('#rpNF').checked ? !v('rpNFd') : !root.querySelector('input[name=rpAsset]:checked') && root.querySelector('input[name=rpAsset]')) return 'Pick the device, or tick “Asset not found” and describe it.'; }
      }
      if (n === 3 && (!v('rpTitle') || !v('rpDesc'))) return 'Give a short title and describe what is happening.';
      return '';
    };
    nav.addEventListener('click', e => {
      const b = e.target.closest('[data-hx]'); if (!b) return;
      if (b.dataset.hx === 'clear') { HDF = null; render(); return; }
      if (b.dataset.hx === 'back') { safe(() => hdfKeep()); HDF.step = Math.max(1, HDF.step - 1); show(); return; }
      const err = need(HDF.step); if (err) return toast(err, 'warn');
      safe(() => hdfKeep()); HDF.step = Math.min(4, HDF.step + 1); show(); window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    wrap.addEventListener('input', () => { sum.innerHTML = summary(root); });
    wrap.addEventListener('change', () => { sum.innerHTML = summary(root); });
    show();
  }

  /* ================================================================ Help centre */
  let helpQ = '', helpCat = '';
  window.hxHelpSearch = q => { helpQ = q; helpCat = ''; render(); setTimeout(() => { const i = document.getElementById('hxQ'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 0); };
  window.hxHelpTopic = id => { helpCat = id; helpQ = ''; render(); };
  VIEWS['hd-help'] = function () {
    const arts = kbPub(), q = helpQ.toLowerCase().trim();
    const hay = a => [a.title, a.symptoms, a.resolution, a.workaround, Array.isArray(a.keywords) ? a.keywords.join(' ') : a.keywords].join(' ').toLowerCase();
    const hits = q ? arts.filter(a => q.split(/\s+/).every(w => hay(a).includes(w))) : helpCat ? arts.filter(a => a.categoryId === helpCat) : [];
    // popular searches: the words most used across articles' keywords and titles (weighted by how often an article helped)
    const STOP = new Set('user guide guides help how what when with your from that this have into using use the and for are you can not via about after before their them then than there these those other others will would should could does done also more most only some such been being which while where who whom why spar'.split(' '));
    const words = {}; arts.forEach(a => new Set(String((Array.isArray(a.keywords) ? a.keywords.join(' ') : a.keywords || '') + ' ' + a.title).toLowerCase().split(/[^a-z0-9-]+/).filter(w => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w))).forEach(w => { words[w] = (words[w] || 0) + 1 + (a.usageCount || 0); }));
    const popularSearch = Object.entries(words).sort((a, b) => b[1] - a[1]).slice(0, 6).map(x => x[0]);
    const cats = Q.active('ticketCategories').map(c => ({ c, n: arts.filter(a => a.categoryId === c.id).length })).sort((a, b) => b.n - a.n).slice(0, 9);
    const popular = arts.slice().sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0)).slice(0, 6);
    const art = a => `<div class="hx-topic hx-in" onclick="uiKbView('${a.id}')"><b>${esc(a.title)}</b><div class="s">${esc(String(a.symptoms || '').slice(0, 120))}</div><div class="c">${esc(Q.nm('ticketCategories', a.categoryId) || '')}${a.usageCount ? ' · used ' + a.usageCount + '×' : ''}</div></div>`;
    const canReport = hasPermission('HELPDESK_REPORT_STORE') || hasPermission('HELPDESK_REPORT_SELF');
    return `<div class="hx-hero hx-in" style="display:block;text-align:center;padding:30px 22px">${ART}<div class="hx-eyebrow" style="margin-top:0">Help centre</div><h1>How can we help?</h1><div class="d">Practical answers and step-by-step fixes from the IT team.</div>
        <div class="hx-search">${I.search}<input class="inp" id="hxQ" type="search" placeholder="Search: printer, card machine, day-end, network…" value="${esc(helpQ)}" oninput="clearTimeout(window.__hxT);window.__hxT=setTimeout(()=>hxHelpSearch(this.value),350)"></div>
        ${popularSearch.length ? `<div class="hx-chips"><span class="small muted" style="align-self:center">Popular:</span>${popularSearch.map(w => `<button type="button" onclick="hxHelpSearch('${esc(w).replace(/'/g, '')}')">${esc(w)}</button>`).join('')}</div>` : ''}</div>
      ${q || helpCat ? `<div class="hx-eyebrow">${q ? 'Results for “' + esc(helpQ) + '”' : esc(Q.nm('ticketCategories', helpCat))}</div><div style="margin-bottom:8px"><button class="btn sm link" onclick="hxHelpSearch('')">← All topics</button></div>${hits.length ? `<div class="hx-topics">${hits.map(art).join('')}</div>` : `<div class="panel"><div class="pb"><b>No article matches that yet.</b> <span class="muted">Raise a ticket and IT will help.</span>${canReport ? ` <button class="btn sm pri" onclick="go('hd-report')">Report a problem</button>` : ''}</div></div>`}`
        : `<div class="hx-eyebrow">Find your answer</div><h2 style="margin:0 0 10px">Browse by topic</h2><div class="hx-topics">${cats.map(x => `<div class="hx-topic hx-in" onclick="hxHelpTopic('${x.c.id}')"><b>${esc(x.c.name)}</b><div class="s">${esc(x.c.description || '')}</div><div class="c">${x.n} article${x.n === 1 ? '' : 's'}</div></div>`).join('')}</div>
        <div class="hx-eyebrow">Step-by-step guidance</div><h2 style="margin:0 0 10px">Popular articles</h2>${popular.length ? `<div class="hx-topics">${popular.map(art).join('')}</div>` : '<div class="small muted">No articles published yet.</div>'}`}
      <div class="hx-quick hx-in" style="margin-top:20px;border-color:var(--line);background:var(--panel)"><div><div class="hx-eyebrow" style="margin:0">Here when you need us</div><b>Still stuck?</b><div class="small muted">Tell us what is happening and IT will help. Your store's response time applies.</div></div><span class="go">${canReport ? `<button class="btn pri" onclick="go('hd-report')">Raise a ticket</button>` : ''} ${hotline() ? `<a class="btn" href="tel:${esc(hotline().replace(/[^\d+]/g, ''))}">${I.phone} ${esc(hotline())}</a>` : ''}</span></div>`;
  };

  /* ================================================================ Branches & terminals */
  safe(() => { ['terminalNo', 'remoteAccessId'].forEach(k => { if (!ASSET_FIELDS.includes(k)) ASSET_FIELDS.push(k); }); });
  if (typeof formModal === 'function') {
    const baseForm = formModal;
    formModal = function (o) {
      if (o && o.action === 'asset.save' && Array.isArray(o.fields) && !o.fields.some(f => f.k === 'terminalNo')) {
        const i = o.fields.findIndex(f => f.k === 'serialNo'), t = o.fields.find(f => f.k === 'tag');
        const cur = safe(() => Q.list('items').find(x => t && x.tag === t.val), null) || {};
        o.fields.splice(i >= 0 ? i + 1 : o.fields.length, 0, T('terminalNo', 'Terminal / till no. (POS)', { val: cur.terminalNo || '' }), T('remoteAccessId', 'Remote access ID (e.g. AnyDesk)', { val: cur.remoteAccessId || '' }));
      }
      return baseForm.apply(this, arguments);
    };
  }
  let brQ = '';
  window.hxBranchSearch = q => { brQ = q; render(); setTimeout(() => { const i = document.getElementById('hxBQ'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 0); };
  VIEWS['hd-branches'] = function () {
    const stores = activeList('locations').filter(l => canAccessLocation(l.id)).sort((a, b) => String(a.name).localeCompare(b.name));
    const assets = Q.list('items').filter(i => i.categoryId === 'CAT-ASSET' && !(Q.get('assetLifecycleStages', i.lifecycleStageId) || {}).isFinal);
    const q = brQ.toLowerCase().trim(), tks = safe(() => visibleTickets(), []).filter(isOpen);
    const hit = (l, a) => !q || [l.name, l.code, a && a.tag, a && a.terminalNo, a && a.serialNo, a && a.remoteAccessId, a && nm('assetTypes', a.typeId)].join(' ').toLowerCase().includes(q);
    const rows = stores.map(l => ({ l, devs: assets.filter(a => a.locationId === l.id) })).filter(x => hit(x.l) || x.devs.some(a => hit(x.l, a)));
    const canEdit = hasPermission('ASSET_LIFECYCLE_MANAGE');
    const dev = a => { const open = tks.filter(t => t.assetId === a.id).length; return `<div class="hx-devc" onclick="go('as-asset',{id:'${a.id}'})"><b>${esc(a.tag)}</b> ${open ? badge(open + ' open', 'amber') : ''}<div class="small">${esc(nm('assetTypes', a.typeId))} · ${esc([a.brand, a.model].filter(Boolean).join(' ') || a.name)}</div><div class="m">${a.terminalNo ? 'Till ' + esc(a.terminalNo) + ' · ' : ''}${a.serialNo ? 'S/N ' + esc(a.serialNo) : ''}${a.remoteAccessId ? ' · remote ' + esc(a.remoteAccessId) : ''}</div></div>`; };
    return pageHead('Branches & terminals', 'Every store with its devices. Keeping terminal numbers and remote-access IDs right helps IT connect faster.', canEdit ? `<button class="btn" onclick="go('as-register')">Asset register</button>` : '') +
      `<div class="panel"><div class="pb"><input class="inp" id="hxBQ" type="search" style="max-width:420px" placeholder="Find a store, till number, serial or remote ID…" value="${esc(brQ)}" oninput="clearTimeout(window.__hxB);window.__hxB=setTimeout(()=>hxBranchSearch(this.value),350)"> <span class="small muted">${rows.length} store(s) · ${rows.reduce((n, x) => n + x.devs.length, 0)} device(s)</span></div></div>` +
      (rows.length ? rows.map(x => { const ds = x.devs.filter(a => !q || hit(x.l, a) || hit(x.l)); const open = tks.filter(t => t.locationId === x.l.id).length; const byType = {}; ds.forEach(a => { const k = nm('assetTypes', a.typeId) || 'Other'; (byType[k] = byType[k] || []).push(a); });
        return `<div class="panel hx-in"><div class="panel-h"><span><b>${esc(x.l.name)}</b> <span class="small muted">${esc(x.l.code || '')}</span> ${open ? badge(open + ' open ticket' + (open > 1 ? 's' : ''), 'amber') : ''}</span><span class="small muted">${ds.length} device(s)${upcomingVisits([x.l.id])[0] ? ' · visit ' + fd(upcomingVisits([x.l.id])[0].date) : ''}</span></div><div class="pb">${ds.length ? Object.entries(byType).sort((a, b) => b[1].length - a[1].length).map(([t, arr]) => `<div class="small muted" style="margin:6px 0">${esc(t)} (${arr.length})</div><div class="hx-dev">${arr.sort((a, b) => String(a.terminalNo || a.tag).localeCompare(String(b.terminalNo || b.tag))).map(dev).join('')}</div>`).join('') : '<span class="small muted">No devices registered at this store.</span>'}</div></div>`; }).join('') : '<div class="empty">No store matches.</div>');
  };

  /* ================================================================ on-site visits */
  const VST = { BOOKED: ['Booked', 'blue'], DONE: ['Done', 'green'], CANCELLED: ['Cancelled', ''] };
  defAction('visit.book', p => ['POST', '/api/v1/tickets/' + p.ticketId + '/visits'], p => {
    if (!canBook()) throw new Error('Only IT technicians can book on-site visits.');
    const t = Q.get('helpdeskTickets', p.ticketId); if (!t) throw new Error('Ticket not found.');
    if (!p.date || p.date < today()) throw new Error('Choose a visit date from today onwards.');
    if (!p.window) throw new Error('Choose the time window.');
    if (!p.technicianUserId && !String(p.technicianName || '').trim()) throw new Error('Name the technician.');
    const v = stamp({ id: uid('VIS'), ticketId: t.id, ticketNo: t.ticketNo, locationId: t.locationId, date: p.date, window: p.window, technicianUserId: p.technicianUserId || '', technicianName: String(p.technicianName || '').trim() || userName(p.technicianUserId), note: p.note || '', status: 'BOOKED' }, true);
    visits().push(v);
    safe(() => TimelineService.add(t.id, 'VISIT', `On-site visit booked for ${fd(v.date)} ${v.window} – ${v.technicianName}`));
    safe(() => X.notifyUsers([t.reporterUserId], `On-site visit booked: ${t.ticketNo}`, `${v.technicianName} will visit ${nm('locations', t.locationId)} on ${fd(v.date)}, ${v.window}.`, { m: 'hd-ticket', p: { id: t.id } }, 'HD_STATUS'));
    AuditService.log('HD_VISIT_BOOKED', 'Ticket', t.id, `${t.ticketNo} visit ${v.date} ${v.window}`, t.locationId);
    return v;
  }, false);
  defAction('visit.update', p => ['PATCH', '/api/v1/visits/' + p.id], p => {
    if (!canBook()) throw new Error('Only IT technicians can update visits.');
    const v = visits().find(x => x.id === p.id); if (!v || v.status !== 'BOOKED') throw new Error('This visit is not open.');
    if (p.status === 'CANCELLED' && !String(p.reason || '').trim()) throw new Error('Enter the reason.');
    v.status = p.status; v.outcome = p.reason || p.outcome || ''; v.closedAt = nowIso(); stamp(v);
    safe(() => TimelineService.add(v.ticketId, 'VISIT', `On-site visit ${p.status === 'DONE' ? 'completed' : 'cancelled'}${v.outcome ? ': ' + v.outcome : ''}`));
    const t = Q.get('helpdeskTickets', v.ticketId); if (t && p.status === 'CANCELLED') safe(() => X.notifyUsers([t.reporterUserId], `On-site visit cancelled: ${t.ticketNo}`, `The visit on ${fd(v.date)} is cancelled: ${v.outcome}`, { m: 'hd-ticket', p: { id: t.id } }, 'HD_STATUS'));
    return v;
  }, false);
  const WINDOWS = ['08:00 – 10:00', '10:00 – 12:00', '12:00 – 14:00', '14:00 – 16:00', '16:00 – 18:00', '18:00 – 22:00 (after hours)'];
  window.hxBookVisit = ticketId => {
    const techs = safe(() => techOpts(''), []);
    formModal({ title: 'Book on-site visit', fields: [D_('date', 'Date', { req: 1, val: today() }), S_('window', 'Time window', WINDOWS.map(w => ({ v: w, l: w })), { req: 1 }), S_('technicianUserId', 'Technician (IT)', [{ v: '', l: '— external / not in the list —' }].concat(techs)), T('technicianName', 'Technician name (if external)'), TA_('note', 'Note for the store (access, contact person)')],
      action: 'visit.book', build: v => Object.assign(v, { ticketId }), msg: 'Visit booked. The store has been told.' });
  };
  window.hxVisitDone = (id, status) => confirmDlg(status === 'DONE' ? 'Mark this visit as done?' : 'Cancel this visit?', reason => run('visit.update', { id, status, reason }, status === 'DONE' ? 'Visit marked done.' : 'Visit cancelled.'), status === 'DONE' ? { reason: 'Outcome (optional)', yes: 'Mark done' } : { danger: 1, reason: 'Reason', yes: 'Cancel visit' });
  function visitPanel(t) {
    const vs = visits().filter(v => v.ticketId === t.id).sort((a, b) => String(b.date).localeCompare(a.date));
    if (!vs.length && !(canBook() && isOpen(t))) return '';
    return `<div class="panel hx-in"><div class="panel-h"><span>On-site visits</span>${canBook() && isOpen(t) ? `<button class="btn sm pri" onclick="hxBookVisit('${t.id}')">${ic('plus')}Book visit</button>` : ''}</div>${vs.length ? table([{ h: 'Date', f: v => `<b>${fd(v.date)}</b><div class="small muted">${esc(v.window)}</div>` }, { h: 'Technician', f: v => esc(v.technicianName || userName(v.technicianUserId)) }, { h: 'Note', f: v => `<span class="small">${esc(v.note || v.outcome || '')}</span>` }, { h: 'Status', f: v => badge(...(VST[v.status] || [v.status])) }, { h: '', f: v => v.status === 'BOOKED' && canBook() ? `<button class="btn sm" onclick="hxVisitDone('${v.id}','DONE')">Done</button> <button class="btn sm link" onclick="hxVisitDone('${v.id}','CANCELLED')">Cancel</button>` : '' }], vs, { noTools: 1 }) : '<div class="pb small muted">No visit booked.</div>'}</div>`;
  }

  /* ================================================================ hooks into existing screens */
  const baseRender = render;
  render = function () {
    const out = baseRender.apply(this, arguments);
    safe(() => {
      const root = document.getElementById('content'); if (!root) return;
      if (ROUTE.m === 'hd-report' && HDF) wizard(root);
      if (ROUTE.m === 'hd-ticket') { const t = Q.get('helpdeskTickets', ROUTE.p.id); if (t && !root.querySelector('.hx-visits')) { const h = visitPanel(t); if (h) root.insertAdjacentHTML('beforeend', `<div class="hx-visits">${h}</div>`); } }
    });
    return out;
  };
  window.SPAR_HDX = { waitingOnMe, upcomingVisits };
})();
